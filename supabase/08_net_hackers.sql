-- Rhizome-terminal: NET search (.txt files), player uploads, and the HACKER role.
-- Run AFTER 01..07, in the Supabase SQL editor. Safe to run more than once.
--
-- NET files
--   * A file is a .txt text with a title, search keywords, an address like
--     "aether/internal/memo-7" (directory + name), an optional soft password and
--     at most one picture (filtered in the browser, like portraits).
--   * Nobody can list NET files except XL. Players find them through net_search(),
--     which only matches keywords, title words or the exact address. Players see
--     the full list of their OWN files only.
--   * HIDDEN files never show up in search; you need the exact address
--     (or a level 3 hacker's directory breach).
--   * Passwords are stored in plain text on purpose: this is a game prop, not real
--     security. Only the file's owner and XL can read them.
--   * Files in the repository's net/ folder are copied in by a GitHub Action
--     (tools/net-sync.mjs) with source = 'github' and no owner.
--
-- HACKER role, levels 1-3 (names live in js/app.js AT.HACK_LEVELS).
-- GUESSES, easy to change in the functions below:
--   * Crack a locked file: hacker level >= the file's HACK level (1-3, default 1).
--   * Breach a directory (list what is in it): level 2+. Level 3 also sees HIDDEN files.
--   * Trace a user ID: level 1 handle, ID-number, roles, credits;
--     level 2 adds wanted status and their NET files; level 3 adds their last 8 messages.
--   * XL and Admin accounts are protected by ICE and cannot be traced.
--   * Every hack is logged. XL sees the whole log; owners see that a file was breached, not by whom.
--   * Players may upload up to 20 files each.

-- ---------------------------------------------------------------- hacker role
alter table public.user_roles drop constraint if exists user_roles_role_check;
alter table public.user_roles add constraint user_roles_role_check
  check (role in ('xl', 'admin', 'citizen', 'security', 'publisher', 'hacker'));
-- Security and hacker carry a level 1-3; every other role has none.
alter table public.user_roles drop constraint if exists user_roles_check;
alter table public.user_roles add constraint user_roles_check
  check ((role in ('security', 'hacker')) = (level is not null));

create or replace function public.hacker_level()
returns smallint
language sql stable security definer set search_path = ''
as $$
  select case when public.has_role('xl') then 3 else coalesce(
    (select level from public.user_roles where user_id = auth.uid() and role = 'hacker'), 0) end::smallint;
$$;

-- ---------------------------------------------------------------- tables
create table if not exists public.net_files (
  id         uuid primary key default gen_random_uuid(),
  address    text not null unique
             check (length(address) <= 120 and address ~ '^[a-z0-9_.-]+(/[a-z0-9_.-]+)*$'),
  dir        text generated always as
             (case when position('/' in address) > 0 then regexp_replace(address, '/[^/]+$', '') else '' end) stored,
  title      text not null check (length(title) between 1 and 120),
  keywords   text[] not null default '{}' check (cardinality(keywords) <= 30),
  body       text not null default '' check (length(body) <= 20000),
  password   text check (password is null or length(password) between 1 and 60),
  hint       text not null default '' check (length(hint) <= 140),
  hack_level smallint not null default 1 check (hack_level between 1 and 3),
  hidden     boolean not null default false,
  image_v    integer not null default 0 check (image_v >= 0),
  owner_id   uuid default auth.uid() references public.profiles (id) on delete cascade,
  source     text not null default 'user' check (source in ('user', 'github', 'xl')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists net_files_owner on public.net_files (owner_id);
create index if not exists net_files_dir on public.net_files (dir);
create index if not exists net_files_keywords on public.net_files using gin (keywords);

-- Who may read a locked file without its password: unlocked by password or cracked.
create table if not exists public.net_access (
  user_id uuid not null references public.profiles (id) on delete cascade,
  file_id uuid not null references public.net_files (id) on delete cascade,
  how     text not null check (how in ('password', 'hack')),
  at      timestamptz not null default now(),
  primary key (user_id, file_id)
);

create table if not exists public.hack_log (
  id        bigint generated always as identity primary key,
  hacker_id uuid references public.profiles (id) on delete set null,
  kind      text not null check (kind in ('file', 'dir', 'id')),
  target    text not null,
  at        timestamptz not null default now()
);
create index if not exists hack_log_at on public.hack_log (at desc);

-- ---------------------------------------------------------------- tidy + quota
-- Lower-case keywords, trim the password, stamp updated_at. Players always own what
-- they write and cannot pose as an imported file. The GitHub import runs with the
-- secret key (auth.uid() is null) and keeps what it sends.
create or replace function public.net_files_tidy()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.address  := lower(trim(new.address));
  new.keywords := coalesce((select array_agg(distinct k) from
                   (select lower(trim(x)) k from unnest(new.keywords) x) s where k <> ''), '{}');
  new.password := nullif(trim(coalesce(new.password, '')), '');
  new.updated_at := now();
  if auth.uid() is not null and not public.has_role('xl') then
    new.owner_id := case when tg_op = 'UPDATE' then old.owner_id else auth.uid() end;
    new.source   := 'user';
    if tg_op = 'INSERT' and (select count(*) from public.net_files where owner_id = auth.uid()) >= 20 then
      raise exception 'AT_NET_QUOTA';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists net_files_tidy on public.net_files;
create trigger net_files_tidy before insert or update on public.net_files
  for each row execute function public.net_files_tidy();

-- ---------------------------------------------------------------- reading
create or replace function public.net_can_read(p_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.net_files f
    where f.id = p_id and (
      f.password is null or f.owner_id = auth.uid() or public.has_role('xl')
      or exists (select 1 from public.net_access a where a.file_id = f.id and a.user_id = auth.uid())));
$$;

-- Search: every word of the query is tried against the keywords (exact, or as the
-- start of a keyword when it is 4+ letters), the whole query against the title,
-- and the exact address. Hidden files only answer to their exact address.
create or replace function public.net_search(p_q text)
returns table (id uuid, address text, title text, keywords text[], locked boolean,
               hack_level smallint, image_v integer, snippet text, mine boolean)
language sql stable security definer set search_path = ''
as $$
  with q as (select lower(trim(coalesce(p_q, ''))) as q),
  words as (
    select distinct w from q, regexp_split_to_table(q.q, '[^a-z0-9_.-]+') w where length(w) >= 2
  ),
  scored as (
    select f.*,
      (case when f.address = q.q then 10 else 0 end)
      + (case when not f.hidden then
           (select count(*) from words, unnest(f.keywords) k
             where k = words.w or (length(words.w) >= 4 and left(k, length(words.w)) = words.w))
           + (case when length(q.q) >= 3 and position(q.q in lower(f.title)) > 0 then 1 else 0 end)
         else 0 end) as score
    from public.net_files f, q
    where length(q.q) >= 2
  )
  select s.id, s.address, s.title, s.keywords,
         not public.net_can_read(s.id), s.hack_level, s.image_v,
         case when public.net_can_read(s.id) then left(s.body, 160) else '' end,
         s.owner_id = auth.uid()
  from scored s
  where s.score > 0
  order by s.score desc, s.updated_at desc
  limit 25;
$$;

-- Open a file by id or address. A right password unlocks it for good (net_access).
-- Locked: body comes back null with the hint. Wrong password: AT_BAD_PASSWORD.
create or replace function public.net_open(p_ref text, p_password text default null)
returns table (id uuid, address text, title text, keywords text[], body text, image_v integer,
               locked boolean, hint text, hack_level smallint, via text, mine boolean, updated_at timestamptz)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  f public.net_files;
begin
  select * into f from public.net_files n
  where n.address = lower(trim(p_ref))
     or (p_ref ~* '^[0-9a-f-]{36}$' and n.id = p_ref::uuid)
  limit 1;
  if f.id is null then raise exception 'AT_NO_SUCH_FILE'; end if;

  if not public.net_can_read(f.id) and nullif(trim(coalesce(p_password, '')), '') is not null then
    if lower(trim(p_password)) <> lower(f.password) then raise exception 'AT_BAD_PASSWORD'; end if;
    insert into public.net_access (user_id, file_id, how) values (auth.uid(), f.id, 'password')
    on conflict do nothing;
  end if;

  return query select f.id, f.address, f.title, f.keywords,
    case when public.net_can_read(f.id) then f.body end,
    case when public.net_can_read(f.id) then f.image_v else 0 end,
    not public.net_can_read(f.id), f.hint, f.hack_level,
    (select a.how from public.net_access a where a.file_id = f.id and a.user_id = auth.uid()),
    f.owner_id = auth.uid(), f.updated_at;
end;
$$;

-- Owners: when were my files breached (by password or hack)? Not by whom.
create or replace function public.net_breaches()
returns table (address text, how text, at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select f.address, a.how, a.at from public.net_access a
  join public.net_files f on f.id = a.file_id
  where f.owner_id = auth.uid() and a.user_id <> auth.uid()
  order by a.at desc limit 50;
$$;

-- ---------------------------------------------------------------- hacking
create or replace function public.hack_file(p_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  f public.net_files;
begin
  if public.hacker_level() = 0 then raise exception 'AT_NOT_HACKER'; end if;
  select * into f from public.net_files where id = p_id;
  if f.id is null then raise exception 'AT_NO_SUCH_FILE'; end if;
  if public.hacker_level() < f.hack_level then raise exception 'AT_HACK_LEVEL'; end if;
  insert into public.net_access (user_id, file_id, how) values (auth.uid(), f.id, 'hack')
  on conflict do nothing;
  insert into public.hack_log (hacker_id, kind, target) values (auth.uid(), 'file', f.address);
end;
$$;

-- List a directory: its files and the names of its subdirectories. '' = the root.
create or replace function public.hack_dir(p_dir text)
returns table (kind text, address text, title text, locked boolean, hack_level smallint, hidden boolean)
language plpgsql volatile security definer set search_path = ''
as $$
declare
  d   text := trim(both '/' from lower(trim(coalesce(p_dir, ''))));
  lvl smallint := public.hacker_level();
begin
  if lvl = 0 then raise exception 'AT_NOT_HACKER'; end if;
  if lvl < 2 then raise exception 'AT_HACK_LEVEL'; end if;
  insert into public.hack_log (hacker_id, kind, target) values (auth.uid(), 'dir', '/' || d);
  return query
    select distinct 'dir'::text,
           case when d = '' then split_part(f.dir, '/', 1)
                else d || '/' || split_part(substr(f.dir, length(d) + 2), '/', 1) end,
           ''::text, false, null::smallint, false
    from public.net_files f
    where (d = '' and f.dir <> '') or f.dir like d || '/%'
    union all
    select 'file', f.address, f.title, not public.net_can_read(f.id), f.hack_level, f.hidden
    from public.net_files f
    where f.dir = d and (not f.hidden or lvl >= 3)
    order by 1, 2;
end;
$$;

-- Trace a citizen by handle or ID-number. What comes back depends on the hacker level.
create or replace function public.hack_id(p_who text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  lvl smallint := public.hacker_level();
  uid uuid := public.find_account(p_who);
  p   public.profiles;
  res jsonb;
begin
  if lvl = 0 then raise exception 'AT_NOT_HACKER'; end if;
  if uid is null then raise exception 'AT_NO_SUCH_ACCOUNT'; end if;
  if exists (select 1 from public.user_roles where user_id = uid and role in ('xl', 'admin'))
     and not public.has_role('xl') then
    raise exception 'AT_ICE';
  end if;
  select * into p from public.profiles where id = uid;
  insert into public.hack_log (hacker_id, kind, target) values (auth.uid(), 'id', p.handle);

  res := jsonb_build_object(
    'level', lvl, 'handle', p.handle, 'id_number', p.game_id, 'portrait_v', p.portrait_v, 'id', p.id,
    'roles', (select coalesce(jsonb_agg(jsonb_build_object('role', role, 'level', level)), '[]')
              from public.user_roles where user_id = uid),
    'credits', (select balance from public.wallets where user_id = uid));
  if lvl >= 2 then
    res := res || jsonb_build_object(
      'wanted', coalesce((select level from public.security_flags where subject_id = uid), 0),
      'files', (select coalesce(jsonb_agg(jsonb_build_object('address', address, 'title', title,
                  'locked', password is not null, 'hack_level', hack_level, 'hidden', hidden) order by address), '[]')
                from public.net_files where owner_id = uid));
  end if;
  if lvl >= 3 then
    res := res || jsonb_build_object('messages', (
      select coalesce(jsonb_agg(t.j order by t.at desc), '[]') from (
        select jsonb_build_object(
                 'dir', case when x.sender_id = uid then 'out' else 'in' end,
                 'with', coalesce((select handle from public.profiles
                                   where id = case when x.sender_id = uid then x.recipient_id else x.sender_id end),
                                  'NODE BROADCAST'),
                 'body', x.body, 'at', x.created_at) as j, x.created_at as at
        from public.messages x
        where x.sender_id = uid or x.recipient_id = uid
        order by x.created_at desc limit 8) t));
  end if;
  return res;
end;
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.hacker_level() from public;
revoke all on function public.net_files_tidy() from public, anon, authenticated;
revoke all on function public.net_can_read(uuid) from public;
revoke all on function public.net_search(text) from public;
revoke all on function public.net_open(text, text) from public;
revoke all on function public.net_breaches() from public;
revoke all on function public.hack_file(uuid) from public;
revoke all on function public.hack_dir(text) from public;
revoke all on function public.hack_id(text) from public;
grant execute on function public.hacker_level() to authenticated;
grant execute on function public.net_can_read(uuid) to authenticated;
grant execute on function public.net_search(text) to authenticated;
grant execute on function public.net_open(text, text) to authenticated;
grant execute on function public.net_breaches() to authenticated;
grant execute on function public.hack_file(uuid) to authenticated;
grant execute on function public.hack_dir(text) to authenticated;
grant execute on function public.hack_id(text) to authenticated;

revoke all on public.net_files, public.net_access, public.hack_log from anon;
grant select, insert, update, delete on public.net_files to authenticated;
grant select on public.net_access, public.hack_log to authenticated;
-- The GitHub import (tools/net-sync.cjs) signs in with the secret key as service_role.
grant select, insert, update, delete on public.net_files to service_role;

-- ---------------------------------------------------------------- row level security
alter table public.net_files  enable row level security;
alter table public.net_access enable row level security;
alter table public.hack_log   enable row level security;

-- Your own files; XL sees and edits all of them. Everyone else goes through net_search().
drop policy if exists "net: read" on public.net_files;
create policy "net: read" on public.net_files for select to authenticated
  using (owner_id = auth.uid() or public.has_role('xl'));
drop policy if exists "net: insert" on public.net_files;
create policy "net: insert" on public.net_files for insert to authenticated
  with check (owner_id = auth.uid() or public.has_role('xl'));
drop policy if exists "net: update" on public.net_files;
create policy "net: update" on public.net_files for update to authenticated
  using (owner_id = auth.uid() or public.has_role('xl'))
  with check (owner_id = auth.uid() or public.has_role('xl'));
drop policy if exists "net: delete" on public.net_files;
create policy "net: delete" on public.net_files for delete to authenticated
  using (owner_id = auth.uid() or public.has_role('xl'));

drop policy if exists "net access: read" on public.net_access;
create policy "net access: read" on public.net_access for select to authenticated
  using (user_id = auth.uid() or public.has_role('xl'));

drop policy if exists "hack log: read" on public.hack_log;
create policy "hack log: read" on public.hack_log for select to authenticated
  using (hacker_id = auth.uid() or public.has_role('xl'));

-- ---------------------------------------------------------------- pictures
-- Bucket "net", one picture per file named <file id>.jpg. Public-read: the link holds
-- the file's random id, so nobody can guess it, but it is not a secret vault.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('net', 'net', true, 524288, array['image/jpeg', 'image/png'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "net pics: read" on storage.objects;
create policy "net pics: read" on storage.objects for select to authenticated
  using (bucket_id = 'net');

-- Write only the picture of a file you own (net_files' own rules decide what you can see).
drop policy if exists "net pics: upload" on storage.objects;
create policy "net pics: upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'net'
              and exists (select 1 from public.net_files f where f.id::text || '.jpg' = name));
drop policy if exists "net pics: replace" on storage.objects;
create policy "net pics: replace" on storage.objects for update to authenticated
  using      (bucket_id = 'net' and exists (select 1 from public.net_files f where f.id::text || '.jpg' = name))
  with check (bucket_id = 'net' and exists (select 1 from public.net_files f where f.id::text || '.jpg' = name));
drop policy if exists "net pics: remove" on storage.objects;
create policy "net pics: remove" on storage.objects for delete to authenticated
  using (bucket_id = 'net' and exists (select 1 from public.net_files f where f.id::text || '.jpg' = name));
