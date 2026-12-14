-- AetherTech terminal: test accounts for the proof of concept
-- Run after 01_schema.sql, in the Supabase SQL editor.
--
-- Every test account uses the password  jackin-2077  (change or delete these before the event).
-- Players log in with their handle; the site turns it into a hidden fake email
-- (handle@aethertech.invalid), so no real email is ever needed or sent.

create or replace function pg_temp.make_user(p_handle text, p_password text)
returns uuid
language plpgsql
as $$
declare
  uid   uuid := gen_random_uuid();
  v_email text := lower(p_handle) || '@aethertech.invalid';
begin
  if exists (select 1 from auth.users u where u.email = v_email) then
    return (select u.id from auth.users u where u.email = v_email);
  end if;

  insert into auth.users (
    instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
    raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
    confirmation_token, recovery_token, email_change_token_new, email_change
  ) values (
    '00000000-0000-0000-0000-000000000000', uid, 'authenticated', 'authenticated',
    v_email, extensions.crypt(p_password, extensions.gen_salt('bf')), now(),
    '{"provider":"email","providers":["email"],"seeded":true}',
    jsonb_build_object('handle', lower(p_handle)),
    now(), now(), '', '', '', ''
  );

  insert into auth.identities (
    id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at
  ) values (
    gen_random_uuid(), uid, uid::text,
    jsonb_build_object('sub', uid::text, 'email', v_email, 'email_verified', true),
    'email', now(), now(), now()
  );

  return uid;  -- the trigger has already made the profile, game ID and citizen role
end;
$$;

do $$
declare
  nyx uuid; patch uuid; rook uuid; vex uuid; halberd uuid; kestrel uuid;
begin
  nyx     := pg_temp.make_user('nyx',     'jackin-2077');  -- XL
  patch   := pg_temp.make_user('patch',   'jackin-2077');  -- Admin
  rook    := pg_temp.make_user('rook',    'jackin-2077');  -- Citizen only
  kestrel := pg_temp.make_user('kestrel', 'jackin-2077');  -- Citizen only
  vex     := pg_temp.make_user('vex',     'jackin-2077');  -- Security, Basic
  halberd := pg_temp.make_user('halberd', 'jackin-2077');  -- Security, Officer

  insert into public.user_roles (user_id, role, level) values
    (nyx,     'xl',       null),
    (patch,   'admin',    null),
    (vex,     'security', 1),
    (halberd, 'security', 3)
  on conflict do nothing;

  update public.profiles set bio = 'Node keeper. You did not see me.'        where id = nyx;
  update public.profiles set bio = 'Account fixer. Lost your chip? Ask.'      where id = patch;
  update public.profiles set bio = 'Courier, South Central. Fast and quiet.'  where id = rook;
  update public.profiles set bio = 'Noodle stand on Foundry Row.'             where id = kestrel;
  update public.profiles set bio = 'Night shift, Girder Spire lobby.'         where id = vex;
  update public.profiles set bio = 'Officer. Questions go through me.'        where id = halberd;

  if not exists (select 1 from public.case_files) then
    insert into public.case_files (subject_id, clearance, title, body, created_by) values
      (rook,    1, 'Loitering, Foundry Row',         'Seen near the Girder Spire service door twice after curfew.', vex),
      (kestrel, 1, 'Vendor permit',                  'Permit valid until end of cycle. No issues.',                 vex),
      (rook,    2, 'Courier route analysis',         'Deliveries overlap with three reported data leaks.',          halberd),
      (rook,    3, 'SEALED: informant status',       'Subject reports to Officer Halberd. Do not detain.',          halberd);
  end if;

  if not exists (select 1 from public.notices) then
    insert into public.notices (author_id, body) values
      (kestrel, 'Noodles half price after the second bell. Bring your own bowl.'),
      (rook,    'Need a ride to the Spire. Paying in credits.');
  end if;
end;
$$;
