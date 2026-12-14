-- AetherTech terminal: proof of concept schema
-- Run this once in the Supabase SQL editor (Dashboard > SQL Editor > New query).
-- It is safe to read top to bottom: tables, a role check helper, then row level security.
--
-- GUESSES (open questions in the brief, marked so they are easy to change):
--   * Game ID format is "AT-" plus 4 digits, assigned by the system.
--   * Security levels: 1 Basic, 2 Agent, 3 Officer. A higher level sees everything a lower one sees.
--   * Only XL can read every case file; Admin cannot (Admin fixes accounts, not investigations).
--   * Anyone logged in can post on the notice board; XL, Admin and the author can remove a post.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- tables

create table if not exists public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  handle     text not null unique check (handle ~ '^[a-z0-9_]{3,20}$'),
  game_id    text not null unique,
  bio        text not null default '' check (length(bio) <= 280),
  created_at timestamptz not null default now()
);

-- One row per role an account holds. Roles stack.
create table if not exists public.user_roles (
  user_id    uuid not null references public.profiles (id) on delete cascade,
  role       text not null check (role in ('xl', 'admin', 'citizen', 'security')),
  -- Only used by the security role: 1 Basic, 2 Agent, 3 Officer.
  level      smallint check (level between 1 and 3),
  granted_at timestamptz not null default now(),
  primary key (user_id, role),
  check ((role = 'security') = (level is not null))
);

-- Security-only record per player.
create table if not exists public.case_files (
  id         bigint generated always as identity primary key,
  subject_id uuid not null references public.profiles (id) on delete cascade,
  clearance  smallint not null default 1 check (clearance between 1 and 3),
  title      text not null,
  body       text not null default '',
  created_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.notices (
  id         bigint generated always as identity primary key,
  author_id  uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  body       text not null check (length(body) between 1 and 500),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- role helpers
-- SECURITY DEFINER so the policies below can check roles without
-- tripping over the user_roles table's own row level security.

create or replace function public.has_role(r text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.user_roles
    where user_id = auth.uid() and role = r
  );
$$;

create or replace function public.security_level()
returns smallint
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select level from public.user_roles where user_id = auth.uid() and role = 'security'),
    0
  )::smallint;
$$;

revoke all on function public.has_role(text) from public;
revoke all on function public.security_level() from public;
grant execute on function public.has_role(text) to authenticated;
grant execute on function public.security_level() to authenticated;

-- ---------------------------------------------------------------- new accounts
-- Every new auth user gets a profile, a game ID and the citizen role.
-- The handle comes from the sign-up metadata: { "handle": "rook" }.

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  new_game_id text;
begin
  loop
    new_game_id := 'AT-' || lpad((floor(random() * 10000))::int::text, 4, '0');
    exit when not exists (select 1 from public.profiles where game_id = new_game_id);
  end loop;

  insert into public.profiles (id, handle, game_id)
  values (new.id, lower(new.raw_user_meta_data ->> 'handle'), new_game_id);

  insert into public.user_roles (user_id, role) values (new.id, 'citizen');
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- row level security

alter table public.profiles   enable row level security;
alter table public.user_roles enable row level security;
alter table public.case_files enable row level security;
alter table public.notices    enable row level security;

-- Nobody logged out sees anything.
revoke all on public.profiles, public.user_roles, public.case_files, public.notices from anon;

-- profiles: everyone logged in can see the directory.
drop policy if exists "profiles: read" on public.profiles;
create policy "profiles: read" on public.profiles
  for select to authenticated using (true);

-- profiles: you edit your own; XL and Admin edit anyone.
drop policy if exists "profiles: update" on public.profiles;
create policy "profiles: update" on public.profiles
  for update to authenticated
  using (id = auth.uid() or public.has_role('xl') or public.has_role('admin'))
  with check (id = auth.uid() or public.has_role('xl') or public.has_role('admin'));

-- Players may only change their bio; handle and game ID stay with staff.
revoke update on public.profiles from authenticated;
grant update (bio) on public.profiles to authenticated;

-- user_roles: you see your own roles; XL and Admin see everyone's.
drop policy if exists "roles: read" on public.user_roles;
create policy "roles: read" on public.user_roles
  for select to authenticated
  using (user_id = auth.uid() or public.has_role('xl') or public.has_role('admin'));

-- user_roles: XL changes any role; Admin changes every role except XL.
drop policy if exists "roles: insert" on public.user_roles;
create policy "roles: insert" on public.user_roles
  for insert to authenticated
  with check (public.has_role('xl') or (public.has_role('admin') and role <> 'xl'));

drop policy if exists "roles: update" on public.user_roles;
create policy "roles: update" on public.user_roles
  for update to authenticated
  using      (public.has_role('xl') or (public.has_role('admin') and role <> 'xl'))
  with check (public.has_role('xl') or (public.has_role('admin') and role <> 'xl'));

drop policy if exists "roles: delete" on public.user_roles;
create policy "roles: delete" on public.user_roles
  for delete to authenticated
  using (public.has_role('xl') or (public.has_role('admin') and role <> 'xl'));

-- case_files: Security sees files at or below its clearance; XL sees all.
-- This is the database-level lock: without the role, a query returns zero rows.
drop policy if exists "cases: read" on public.case_files;
create policy "cases: read" on public.case_files
  for select to authenticated
  using (public.has_role('xl') or clearance <= public.security_level());

-- case_files: Security writes within its own clearance; XL writes anything.
drop policy if exists "cases: write" on public.case_files;
create policy "cases: write" on public.case_files
  for insert to authenticated
  with check (
    public.has_role('xl')
    or (clearance <= public.security_level() and created_by = auth.uid())
  );

drop policy if exists "cases: delete" on public.case_files;
create policy "cases: delete" on public.case_files
  for delete to authenticated
  using (public.has_role('xl') or (public.security_level() >= 3 and clearance <= public.security_level()));

-- notices: anyone logged in reads and posts as themselves.
drop policy if exists "notices: read" on public.notices;
create policy "notices: read" on public.notices
  for select to authenticated using (true);

drop policy if exists "notices: post" on public.notices;
create policy "notices: post" on public.notices
  for insert to authenticated with check (author_id = auth.uid());

drop policy if exists "notices: remove" on public.notices;
create policy "notices: remove" on public.notices
  for delete to authenticated
  using (author_id = auth.uid() or public.has_role('xl') or public.has_role('admin'));
