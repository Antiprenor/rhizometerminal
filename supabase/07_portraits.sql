-- AetherTech terminal: citizen portraits
-- Run AFTER 01_schema.sql, in the Supabase SQL editor. Safe to run more than once.
--
-- The browser crops the picture to 4:5, runs it through the amber CRT filter and
-- uploads a small JPEG (240x300, about 20-40 KB). Only that filtered copy is stored;
-- the original photo never leaves the player's device.
--
-- Storage: bucket "portraits", one file per citizen named <account id>.jpg.
-- profiles.portrait_v counts uploads (0 = no portrait) so browsers fetch the new picture.
--
-- GUESSES (easy to change):
--   * The bucket is public-read: anyone with the exact link can see a portrait. Links
--     contain the random account id, so they cannot be guessed or listed.
--   * Players set their own portrait. XL and Admin can replace or remove anyone's.
--   * Max 300 KB per file (the filtered JPEG is far smaller).

-- ---------------------------------------------------------------- profile column
alter table public.profiles add column if not exists portrait_v integer not null default 0
  check (portrait_v >= 0);

-- Players may change their bio and portrait version; handle and game ID stay with staff.
grant update (bio, portrait_v) on public.profiles to authenticated;

-- ---------------------------------------------------------------- bucket
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('portraits', 'portraits', true, 307200, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ---------------------------------------------------------------- who may write
-- Your own file is "<your account id>.jpg". XL and Admin may write any portrait.
-- Uploading with upsert needs read, insert and update.

drop policy if exists "portraits: read" on storage.objects;
create policy "portraits: read" on storage.objects
  for select to authenticated
  using (bucket_id = 'portraits');

drop policy if exists "portraits: upload" on storage.objects;
create policy "portraits: upload" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'portraits'
              and (name = auth.uid()::text || '.jpg' or public.has_role('xl') or public.has_role('admin')));

drop policy if exists "portraits: replace" on storage.objects;
create policy "portraits: replace" on storage.objects
  for update to authenticated
  using      (bucket_id = 'portraits'
              and (name = auth.uid()::text || '.jpg' or public.has_role('xl') or public.has_role('admin')))
  with check (bucket_id = 'portraits'
              and (name = auth.uid()::text || '.jpg' or public.has_role('xl') or public.has_role('admin')));

drop policy if exists "portraits: remove" on storage.objects;
create policy "portraits: remove" on storage.objects
  for delete to authenticated
  using (bucket_id = 'portraits'
         and (name = auth.uid()::text || '.jpg' or public.has_role('xl') or public.has_role('admin')));
