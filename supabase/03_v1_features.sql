-- AetherTech terminal: V1 features (news, messages, credits, XL panel)
-- Run AFTER 01_schema.sql, in the Supabase SQL editor. Safe to run more than once.
--
-- GUESSES (open questions in the brief, marked so they are easy to change):
--   * Every account starts with 500 credits (private.settings 'starting_credits').
--   * The currency's in-world name is not chosen; the site shows "CR" (js/app.js AT.CURRENCY).
--   * Only XL reads other people's private messages; Admin does not.
--   * Only XL mints and takes credits; Admin can see balances but not change them.
--   * Broadcasts land in each recipient's inbox as a message from "NODE BROADCAST".
--   * Publishers can save drafts that only Publishers and XL see.

-- ---------------------------------------------------------------- Publisher role
alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check
  check (role in ('xl', 'admin', 'citizen', 'security', 'publisher'));

insert into private.settings (key, value) values ('starting_credits', '500')
on conflict (key) do nothing;

-- ---------------------------------------------------------------- news
create table if not exists public.news (
  id         bigint generated always as identity primary key,
  headline   text not null check (length(headline) between 1 and 120),
  teaser     text not null default '' check (length(teaser) <= 280),
  body       text not null default '' check (length(body) <= 20000),
  published  boolean not null default true,
  author_id  uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.touch_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin new.updated_at := now(); return new; end; $$;

drop trigger if exists news_touch on public.news;
create trigger news_touch before update on public.news
  for each row execute function public.touch_updated_at();

-- ---------------------------------------------------------------- messages
-- One-to-one messages. sender_id null = NODE BROADCAST (sent by XL through broadcast()).
-- Not secure on purpose (players agree at sign-up); the database still keeps
-- other players out until the V2 inbox breach minigame.
create table if not exists public.messages (
  id           bigint generated always as identity primary key,
  sender_id    uuid references public.profiles (id) on delete set null,
  recipient_id uuid not null references public.profiles (id) on delete cascade,
  body         text not null check (length(body) between 1 and 2000),
  created_at   timestamptz not null default now(),
  read_at      timestamptz
);
create index if not exists messages_recipient on public.messages (recipient_id, created_at desc);
create index if not exists messages_sender on public.messages (sender_id, created_at desc);
create index if not exists messages_unread on public.messages (recipient_id) where read_at is null;

-- ---------------------------------------------------------------- credits
-- Balances live in wallets; every change is a ledger line. Nobody writes either
-- table directly: send_credits() and adjust_credits() below do it in one step.
create table if not exists public.wallets (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  balance bigint not null default 0 check (balance >= 0)
);

create table if not exists public.ledger (
  id         bigint generated always as identity primary key,
  from_id    uuid references public.profiles (id) on delete set null, -- null = minted by XL
  to_id      uuid references public.profiles (id) on delete set null, -- null = taken by XL
  amount     bigint not null check (amount > 0),
  memo       text not null default '' check (length(memo) <= 140),
  kind       text not null check (kind in ('transfer', 'mint', 'take', 'start')),
  by_id      uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ledger_from on public.ledger (from_id, created_at desc);
create index if not exists ledger_to on public.ledger (to_id, created_at desc);

-- Every existing account gets a wallet with the starting balance.
insert into public.wallets (user_id, balance)
select p.id, (select value::bigint from private.settings where key = 'starting_credits')
from public.profiles p
on conflict (user_id) do nothing;

-- New accounts get theirs straight after their profile is made.
create or replace function public.handle_new_profile()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  start bigint := coalesce((select value::bigint from private.settings where key = 'starting_credits'), 0);
begin
  insert into public.wallets (user_id, balance) values (new.id, start) on conflict do nothing;
  if start > 0 then
    insert into public.ledger (to_id, amount, memo, kind) values (new.id, start, 'Starting balance', 'start');
  end if;
  return new;
end;
$$;

drop trigger if exists on_profile_created on public.profiles;
create trigger on_profile_created
  after insert on public.profiles
  for each row execute function public.handle_new_profile();

-- Look up an account by handle or game ID (case-insensitive).
create or replace function public.find_account(p_who text)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select id from public.profiles
  where handle = lower(trim(p_who)) or game_id = upper(trim(p_who))
  limit 1;
$$;

-- Send credits: checks and moves the balance in one locked step.
-- Errors the page translates: AT_NO_SUCH_ACCOUNT, AT_SELF, AT_BAD_AMOUNT, AT_INSUFFICIENT.
create or replace function public.send_credits(p_to text, p_amount bigint, p_memo text default '')
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me   uuid := auth.uid();
  dest uuid := public.find_account(p_to);
  left_over bigint;
begin
  if me is null then raise exception 'AT_ACCESS_DENIED'; end if;
  if dest is null then raise exception 'AT_NO_SUCH_ACCOUNT'; end if;
  if dest = me then raise exception 'AT_SELF'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000000 then raise exception 'AT_BAD_AMOUNT'; end if;

  -- Lock both wallets in a fixed order so two crossing transfers cannot deadlock.
  perform 1 from public.wallets where user_id in (me, dest) order by user_id for update;

  update public.wallets set balance = balance - p_amount
  where user_id = me and balance >= p_amount
  returning balance into left_over;
  if left_over is null then raise exception 'AT_INSUFFICIENT'; end if;

  insert into public.wallets (user_id, balance) values (dest, p_amount)
  on conflict (user_id) do update set balance = public.wallets.balance + excluded.balance;

  insert into public.ledger (from_id, to_id, amount, memo, kind, by_id)
  values (me, dest, p_amount, left(coalesce(p_memo, ''), 140), 'transfer', me);
  return left_over;
end;
$$;

-- XL only: mint (positive) or take (negative) credits from one account.
-- Taking never goes below zero; it takes what is there.
create or replace function public.adjust_credits(p_user uuid, p_delta bigint, p_memo text default '')
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare
  now_bal bigint;
  moved   bigint;
begin
  if not public.has_role('xl') then raise exception 'AT_ACCESS_DENIED'; end if;
  if p_delta is null or p_delta = 0 then raise exception 'AT_BAD_AMOUNT'; end if;

  insert into public.wallets (user_id, balance) values (p_user, 0) on conflict do nothing;
  select balance into now_bal from public.wallets where user_id = p_user for update;
  moved := case when p_delta > 0 then p_delta else least(-p_delta, now_bal) end;
  if moved = 0 then return now_bal; end if;

  update public.wallets
  set balance = balance + case when p_delta > 0 then moved else -moved end
  where user_id = p_user
  returning balance into now_bal;

  insert into public.ledger (from_id, to_id, amount, memo, kind, by_id)
  values (case when p_delta < 0 then p_user end, case when p_delta > 0 then p_user end,
          moved, left(coalesce(p_memo, ''), 140), case when p_delta > 0 then 'mint' else 'take' end, auth.uid());
  return now_bal;
end;
$$;

-- XL only: send a NODE BROADCAST to everyone, or to everyone holding one role.
-- Returns how many inboxes it reached.
create or replace function public.broadcast(p_body text, p_role text default null)
returns integer
language plpgsql volatile security definer set search_path = ''
as $$
declare n integer;
begin
  if not public.has_role('xl') then raise exception 'AT_ACCESS_DENIED'; end if;
  insert into public.messages (sender_id, recipient_id, body)
  select null, p.id, p_body from public.profiles p
  where p_role is null or exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = p_role);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Mark a whole conversation read. p_with null = the NODE BROADCAST thread.
create or replace function public.mark_read(p_with uuid)
returns void
language sql volatile security definer set search_path = ''
as $$
  update public.messages set read_at = now()
  where recipient_id = auth.uid() and read_at is null and sender_id is not distinct from p_with;
$$;

revoke all on function public.touch_updated_at() from public, anon, authenticated;
revoke all on function public.handle_new_profile() from public, anon, authenticated;
revoke all on function public.find_account(text) from public;
revoke all on function public.send_credits(text, bigint, text) from public;
revoke all on function public.adjust_credits(uuid, bigint, text) from public;
revoke all on function public.broadcast(text, text) from public;
revoke all on function public.mark_read(uuid) from public;
grant execute on function public.find_account(text) to authenticated;
grant execute on function public.send_credits(text, bigint, text) to authenticated;
grant execute on function public.adjust_credits(uuid, bigint, text) to authenticated;
grant execute on function public.broadcast(text, text) to authenticated;
grant execute on function public.mark_read(uuid) to authenticated;

-- ---------------------------------------------------------------- row level security
alter table public.news     enable row level security;
alter table public.messages enable row level security;
alter table public.wallets  enable row level security;
alter table public.ledger   enable row level security;

revoke all on public.news, public.messages, public.wallets, public.ledger from anon;
revoke all on public.news, public.messages, public.wallets, public.ledger from authenticated;
-- This project does not auto-grant, so grant exactly what the site needs.
grant select, insert, update, delete on public.news     to authenticated;
grant select, insert, delete         on public.messages to authenticated;
grant select                         on public.wallets  to authenticated;
grant select                         on public.ledger   to authenticated;

-- news: everyone logged in reads published items; Publisher and XL see drafts and write.
drop policy if exists "news: read" on public.news;
create policy "news: read" on public.news
  for select to authenticated
  using (published or public.has_role('publisher') or public.has_role('xl'));

drop policy if exists "news: write" on public.news;
create policy "news: write" on public.news
  for all to authenticated
  using (public.has_role('publisher') or public.has_role('xl'))
  with check (public.has_role('publisher') or public.has_role('xl'));

-- messages: you read what you sent and received; XL reads everything.
drop policy if exists "messages: read" on public.messages;
create policy "messages: read" on public.messages
  for select to authenticated
  using (sender_id = auth.uid() or recipient_id = auth.uid() or public.has_role('xl'));

-- messages: you send only as yourself (broadcasts go through broadcast()).
drop policy if exists "messages: send" on public.messages;
create policy "messages: send" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and recipient_id <> auth.uid() and read_at is null);

-- messages: XL can wipe any message.
drop policy if exists "messages: delete" on public.messages;
create policy "messages: delete" on public.messages
  for delete to authenticated using (public.has_role('xl'));

-- wallets and ledger: your own; XL and Admin see all.
drop policy if exists "wallets: read" on public.wallets;
create policy "wallets: read" on public.wallets
  for select to authenticated
  using (user_id = auth.uid() or public.has_role('xl') or public.has_role('admin'));

drop policy if exists "ledger: read" on public.ledger;
create policy "ledger: read" on public.ledger
  for select to authenticated
  using (from_id = auth.uid() or to_id = auth.uid() or public.has_role('xl') or public.has_role('admin'));

-- ---------------------------------------------------------------- live pings
-- Realtime sends new messages and credit movements to the open page.
-- It respects the read policies above, so you only hear about your own.
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'messages') then
    alter publication supabase_realtime add table public.messages;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'ledger') then
    alter publication supabase_realtime add table public.ledger;
  end if;
end;
$$;
