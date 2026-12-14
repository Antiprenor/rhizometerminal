-- AetherTech terminal: citizen profiles, Security notes and wanted flags
-- Run AFTER 01_schema.sql (and 03/05 if you use them), in the Supabase SQL editor.
-- Safe to run more than once.
--
-- What it adds:
--   * security_notes: free notes on a citizen. Every Security level reads and writes them.
--   * security_flags: one wanted status per citizen, four levels (names below), plus
--     flag_history, a log of every change with who and when.
--   * Nobody sees notes, flags or case files about THEMSELVES, even if they are Security.
--     Citizens without the Security role never see any of it. XL sees and edits everything.
--
-- Wanted levels (the site shows the code and label; names live in js/app.js AT.WANTED):
--   0  CLEAR               no flag (no row)
--   1  ON RECORD    (REC)  has committed offences, not wanted
--   2  PERSON OF INTEREST (POI)  wanted for questioning
--   3  DETAIN       (DET)  wanted for apprehension
--   4  PRIORITY TARGET (PRI)  major wanted
--
-- GUESSES (easy to change):
--   * Security level caps how high you can flag: Basic up to POI, Agent up to DETAIN,
--     Officer and XL up to PRIORITY TARGET. You can only change or clear a flag that is
--     within your cap, so a Basic cannot clear a DETAIN.
--   * Notes are not split by clearance; the older case files (01_schema.sql) still are.
--   * A note can be removed by its author, any Officer, or XL.
--   * Admin gets no access to notes or flags (Admin fixes accounts, not investigations).

-- ---------------------------------------------------------------- helpers

-- True when the logged-in user may see the Security file on p_subject.
create or replace function public.can_see_file(p_subject uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select public.has_role('xl')
      or (public.has_role('security') and p_subject is distinct from auth.uid());
$$;

-- Highest wanted level the logged-in user may set: 0 none, 2 Basic, 3 Agent, 4 Officer/XL.
create or replace function public.max_flag()
returns smallint
language sql stable security definer set search_path = ''
as $$
  select case
    when public.has_role('xl') then 4
    when public.security_level() >= 1 then least(public.security_level() + 1, 4)
    else 0
  end::smallint;
$$;

revoke all on function public.can_see_file(uuid) from public;
revoke all on function public.max_flag() from public;
grant execute on function public.can_see_file(uuid) to authenticated;
grant execute on function public.max_flag() to authenticated;

-- ---------------------------------------------------------------- tables

create table if not exists public.security_notes (
  id         bigint generated always as identity primary key,
  subject_id uuid not null references public.profiles (id) on delete cascade,
  author_id  uuid default auth.uid() references public.profiles (id) on delete set null,
  body       text not null check (length(body) between 1 and 2000),
  created_at timestamptz not null default now()
);
create index if not exists security_notes_subject on public.security_notes (subject_id, created_at desc);

-- Current wanted status. No row = CLEAR.
create table if not exists public.security_flags (
  subject_id uuid primary key references public.profiles (id) on delete cascade,
  level      smallint not null check (level between 1 and 4),
  reason     text not null default '' check (length(reason) <= 280),
  set_by     uuid references public.profiles (id) on delete set null,
  set_at     timestamptz not null default now()
);

create table if not exists public.flag_history (
  id         bigint generated always as identity primary key,
  subject_id uuid not null references public.profiles (id) on delete cascade,
  old_level  smallint not null,
  new_level  smallint not null,
  reason     text not null default '',
  set_by     uuid references public.profiles (id) on delete set null,
  set_at     timestamptz not null default now()
);
create index if not exists flag_history_subject on public.flag_history (subject_id, set_at desc);

-- ---------------------------------------------------------------- set_flag
-- The only way to change a flag. p_level 0 clears it.
-- Errors the page translates: AT_ACCESS_DENIED, AT_BAD_LEVEL, AT_CLEARANCE.
create or replace function public.set_flag(p_subject uuid, p_level smallint, p_reason text default '')
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  cur smallint;
begin
  if not public.can_see_file(p_subject) then
    raise exception 'AT_ACCESS_DENIED';
  end if;
  if p_level is null or p_level not between 0 and 4 then
    raise exception 'AT_BAD_LEVEL';
  end if;

  select level into cur from public.security_flags where subject_id = p_subject for update;
  cur := coalesce(cur, 0);
  if greatest(cur, p_level) > public.max_flag() then
    raise exception 'AT_CLEARANCE';
  end if;
  if cur = p_level and p_level = 0 then
    return;
  end if;

  if p_level = 0 then
    delete from public.security_flags where subject_id = p_subject;
  else
    insert into public.security_flags (subject_id, level, reason, set_by, set_at)
    values (p_subject, p_level, left(coalesce(p_reason, ''), 280), auth.uid(), now())
    on conflict (subject_id) do update
      set level = excluded.level, reason = excluded.reason, set_by = excluded.set_by, set_at = excluded.set_at;
  end if;

  insert into public.flag_history (subject_id, old_level, new_level, reason, set_by)
  values (p_subject, cur, p_level, left(coalesce(p_reason, ''), 280), auth.uid());
end;
$$;

revoke all on function public.set_flag(uuid, smallint, text) from public;
grant execute on function public.set_flag(uuid, smallint, text) to authenticated;

-- ---------------------------------------------------------------- row level security

alter table public.security_notes enable row level security;
alter table public.security_flags enable row level security;
alter table public.flag_history   enable row level security;

revoke all on public.security_notes, public.security_flags, public.flag_history from anon, authenticated;
-- This project does not grant new tables to logged-in users automatically.
-- Flags and history are read-only here; set_flag() writes them.
grant select                 on public.security_notes to authenticated;
grant insert (subject_id, body) on public.security_notes to authenticated;
grant delete                 on public.security_notes to authenticated;
grant select                 on public.security_flags to authenticated;
grant select                 on public.flag_history   to authenticated;

drop policy if exists "notes: read" on public.security_notes;
create policy "notes: read" on public.security_notes
  for select to authenticated using (public.can_see_file(subject_id));

drop policy if exists "notes: write" on public.security_notes;
create policy "notes: write" on public.security_notes
  for insert to authenticated
  with check (public.can_see_file(subject_id) and author_id = auth.uid());

drop policy if exists "notes: remove" on public.security_notes;
create policy "notes: remove" on public.security_notes
  for delete to authenticated
  using (public.can_see_file(subject_id)
         and (author_id = auth.uid() or public.has_role('xl') or public.security_level() >= 3));

drop policy if exists "flags: read" on public.security_flags;
create policy "flags: read" on public.security_flags
  for select to authenticated using (public.can_see_file(subject_id));

drop policy if exists "flag history: read" on public.flag_history;
create policy "flag history: read" on public.flag_history
  for select to authenticated using (public.can_see_file(subject_id));

-- ---------------------------------------------------------------- case files: hide your own
-- Case files (01_schema.sql) now follow the same rule: a Security player never sees
-- or writes entries about themselves. Clearance levels still apply as before.

drop policy if exists "cases: read" on public.case_files;
create policy "cases: read" on public.case_files
  for select to authenticated
  using (public.has_role('xl')
         or (clearance <= public.security_level() and subject_id <> auth.uid()));

drop policy if exists "cases: write" on public.case_files;
create policy "cases: write" on public.case_files
  for insert to authenticated
  with check (
    public.has_role('xl')
    or (clearance <= public.security_level() and created_by = auth.uid() and subject_id <> auth.uid())
  );

drop policy if exists "cases: delete" on public.case_files;
create policy "cases: delete" on public.case_files
  for delete to authenticated
  using (public.has_role('xl')
         or (public.security_level() >= 3 and clearance <= public.security_level() and subject_id <> auth.uid()));

-- ---------------------------------------------------------------- test content
-- Only when the test accounts from 02_seed.sql exist and nothing is flagged yet.
do $$
declare
  rook uuid    := (select id from public.profiles where handle = 'rook');
  kestrel uuid := (select id from public.profiles where handle = 'kestrel');
  vex uuid     := (select id from public.profiles where handle = 'vex');
  halberd uuid := (select id from public.profiles where handle = 'halberd');
begin
  if rook is null or halberd is null or exists (select 1 from public.flag_history) then
    return;
  end if;
  insert into public.security_flags (subject_id, level, reason, set_by) values
    (rook,    2, 'Route overlaps three data leaks. Bring in for a chat.', halberd),
    (kestrel, 1, 'Unlicensed power tap, fined and settled.',              vex);
  insert into public.flag_history (subject_id, old_level, new_level, reason, set_by) values
    (rook,    0, 2, 'Route overlaps three data leaks. Bring in for a chat.', halberd),
    (kestrel, 0, 1, 'Unlicensed power tap, fined and settled.',              vex);
  insert into public.security_notes (subject_id, author_id, body) values
    (rook,    vex,     'Carries a grey courier bag, never opens it in public.'),
    (rook,    halberd, 'Do not detain without asking me first.'),
    (halberd, vex,     'Officer meets rook off the books. Logging it anyway.');
end;
$$;
