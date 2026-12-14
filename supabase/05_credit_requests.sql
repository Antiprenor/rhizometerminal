-- AetherTech terminal: ask for credits and pay inside a message thread.
-- Run AFTER 03_v1_features.sql, in the Supabase SQL editor. Safe to run more than once.
--
-- In a chat a player can:
--   * REQUEST credits: the other side gets a card with PAY and DECLINE; the asker can CANCEL.
--   * SEND credits without being asked (also from the wallet page): shows as a payment in the chat.
-- Every step leaves a message in the thread, so the other side gets a live ping.
--
-- GUESS: a request stays open until it is paid, declined or cancelled (no expiry).

-- ---------------------------------------------------------------- messages can carry credits
alter table public.messages add column if not exists kind text not null default 'text';
alter table public.messages add column if not exists amount bigint;
alter table public.messages add column if not exists request_id bigint;
alter table public.messages drop constraint if exists messages_kind_check;
alter table public.messages add constraint messages_kind_check
  check (kind in ('text', 'request', 'payment', 'declined', 'cancelled'));

create table if not exists public.credit_requests (
  id           bigint generated always as identity primary key,
  requester_id uuid not null references public.profiles (id) on delete cascade,
  payer_id     uuid not null references public.profiles (id) on delete cascade,
  amount       bigint not null check (amount > 0),
  memo         text not null default '' check (length(memo) <= 140),
  status       text not null default 'pending' check (status in ('pending', 'paid', 'declined', 'cancelled')),
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz
);
create index if not exists credit_requests_payer on public.credit_requests (payer_id, status);
create index if not exists credit_requests_requester on public.credit_requests (requester_id, status);

-- Players may only write plain text messages themselves; credit messages come from the functions below.
drop policy if exists "messages: send" on public.messages;
create policy "messages: send" on public.messages
  for insert to authenticated
  with check (sender_id = auth.uid() and recipient_id <> auth.uid() and read_at is null
              and kind = 'text' and amount is null and request_id is null);

-- ---------------------------------------------------------------- the one place credits move between players
-- Lives in the private schema, so the API cannot call it; only the functions below do.
create or replace function private.move_credits(p_from uuid, p_to uuid, p_amount bigint, p_memo text)
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare left_over bigint;
begin
  if p_amount is null or p_amount <= 0 or p_amount > 1000000000 then raise exception 'AT_BAD_AMOUNT'; end if;
  if p_from = p_to then raise exception 'AT_SELF'; end if;

  -- Lock both wallets in a fixed order so two crossing transfers cannot deadlock.
  perform 1 from public.wallets where user_id in (p_from, p_to) order by user_id for update;

  update public.wallets set balance = balance - p_amount
  where user_id = p_from and balance >= p_amount
  returning balance into left_over;
  if left_over is null then raise exception 'AT_INSUFFICIENT'; end if;

  insert into public.wallets (user_id, balance) values (p_to, p_amount)
  on conflict (user_id) do update set balance = public.wallets.balance + excluded.balance;

  insert into public.ledger (from_id, to_id, amount, memo, kind, by_id)
  values (p_from, p_to, p_amount, left(coalesce(p_memo, ''), 140), 'transfer', p_from);
  return left_over;
end;
$$;
revoke all on function private.move_credits(uuid, uuid, bigint, text) from public, anon, authenticated;

-- Text shown for a credit message in inbox previews and on the XL intercept.
create or replace function private.credit_text(p_label text, p_amount bigint, p_memo text)
returns text language sql immutable set search_path = ''
as $$ select p_label || ' ' || p_amount || ' CR' || case when coalesce(p_memo, '') <> '' then ': ' || p_memo else '' end $$;

-- ---------------------------------------------------------------- send without being asked
-- Same signature as before, so the wallet page keeps working; now it also drops a payment into the chat.
create or replace function public.send_credits(p_to text, p_amount bigint, p_memo text default '')
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me   uuid := auth.uid();
  dest uuid := public.find_account(p_to);
  left_over bigint;
  memo text := left(trim(coalesce(p_memo, '')), 140);
begin
  if me is null then raise exception 'AT_ACCESS_DENIED'; end if;
  if dest is null then raise exception 'AT_NO_SUCH_ACCOUNT'; end if;
  left_over := private.move_credits(me, dest, p_amount, memo);
  insert into public.messages (sender_id, recipient_id, body, kind, amount)
  values (me, dest, private.credit_text('SENT', p_amount, memo), 'payment', p_amount);
  return left_over;
end;
$$;

-- ---------------------------------------------------------------- ask for credits
create or replace function public.request_credits(p_from text, p_amount bigint, p_memo text default '')
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me    uuid := auth.uid();
  payer uuid := public.find_account(p_from);
  rid   bigint;
  memo  text := left(trim(coalesce(p_memo, '')), 140);
begin
  if me is null then raise exception 'AT_ACCESS_DENIED'; end if;
  if payer is null then raise exception 'AT_NO_SUCH_ACCOUNT'; end if;
  if payer = me then raise exception 'AT_SELF'; end if;
  if p_amount is null or p_amount <= 0 or p_amount > 1000000000 then raise exception 'AT_BAD_AMOUNT'; end if;
  -- Spam brake: at most 5 open requests to the same person.
  if (select count(*) from public.credit_requests
      where requester_id = me and payer_id = payer and status = 'pending') >= 5 then
    raise exception 'AT_TOO_MANY_REQUESTS';
  end if;

  insert into public.credit_requests (requester_id, payer_id, amount, memo)
  values (me, payer, p_amount, memo) returning id into rid;
  insert into public.messages (sender_id, recipient_id, body, kind, amount, request_id)
  values (me, payer, private.credit_text('REQUEST', p_amount, memo), 'request', p_amount, rid);
  return rid;
end;
$$;

-- Payer approves: credits move and the request closes in the same step.
create or replace function public.pay_request(p_id bigint)
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  r  public.credit_requests;
  left_over bigint;
begin
  select * into r from public.credit_requests where id = p_id for update;
  if r.id is null or r.payer_id is distinct from me then raise exception 'AT_ACCESS_DENIED'; end if;
  if r.status <> 'pending' then raise exception 'AT_REQUEST_CLOSED'; end if;

  left_over := private.move_credits(me, r.requester_id, r.amount, r.memo);
  update public.credit_requests set status = 'paid', resolved_at = now() where id = p_id;
  insert into public.messages (sender_id, recipient_id, body, kind, amount, request_id)
  values (me, r.requester_id, private.credit_text('PAID', r.amount, r.memo), 'payment', r.amount, p_id);
  return left_over;
end;
$$;

-- Payer declines, or the asker cancels.
create or replace function public.close_request(p_id bigint)
returns text
language plpgsql volatile security definer set search_path = ''
as $$
declare
  me uuid := auth.uid();
  r  public.credit_requests;
  new_status text;
begin
  select * into r from public.credit_requests where id = p_id for update;
  if r.id is null or me not in (r.payer_id, r.requester_id) then raise exception 'AT_ACCESS_DENIED'; end if;
  if r.status <> 'pending' then raise exception 'AT_REQUEST_CLOSED'; end if;

  new_status := case when me = r.payer_id then 'declined' else 'cancelled' end;
  update public.credit_requests set status = new_status, resolved_at = now() where id = p_id;
  insert into public.messages (sender_id, recipient_id, body, kind, amount, request_id)
  values (me, case when me = r.payer_id then r.requester_id else r.payer_id end,
          private.credit_text(upper(new_status), r.amount, r.memo), new_status, r.amount, p_id);
  return new_status;
end;
$$;

revoke all on function private.credit_text(text, bigint, text) from public, anon, authenticated;
revoke all on function public.request_credits(text, bigint, text) from public;
revoke all on function public.pay_request(bigint) from public;
revoke all on function public.close_request(bigint) from public;
grant execute on function public.request_credits(text, bigint, text) to authenticated;
grant execute on function public.pay_request(bigint) to authenticated;
grant execute on function public.close_request(bigint) to authenticated;

-- ---------------------------------------------------------------- access
alter table public.credit_requests enable row level security;
revoke all on public.credit_requests from anon, authenticated;
grant select on public.credit_requests to authenticated;

drop policy if exists "requests: read" on public.credit_requests;
create policy "requests: read" on public.credit_requests
  for select to authenticated
  using (requester_id = auth.uid() or payer_id = auth.uid() or public.has_role('xl'));
