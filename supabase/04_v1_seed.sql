-- AetherTech terminal: test content for the V1 features.
-- Run after 03_v1_features.sql (and after 02_seed.sql, which makes the test accounts).
-- Only adds things when the tables are empty, so it is safe to run again.

do $$
declare
  nyx uuid     := (select id from public.profiles where handle = 'nyx');
  rook uuid    := (select id from public.profiles where handle = 'rook');
  kestrel uuid := (select id from public.profiles where handle = 'kestrel');
  vex uuid     := (select id from public.profiles where handle = 'vex');
begin
  -- kestrel runs the noodle stand and, now, the news feed.
  if kestrel is not null then
    insert into public.user_roles (user_id, role) values (kestrel, 'publisher') on conflict do nothing;
  end if;

  if not exists (select 1 from public.news) then
    insert into public.news (headline, teaser, body, author_id, created_at) values
      ('Penthouse on Girder Spire nears completion',
       'Framewerks Construction tops out Level 41 at 77 Foundry Row.',
       E'Framewerks Construction confirmed this cycle that the penthouse on Level 41 of Girder Spire, 77 Foundry Row, is weeks from handover.\n\nThe design is credited to architect Had Di-Kjall, whose office declined to name the buyer. Residents of South Central report night deliveries to the service door.',
       kestrel, now() - interval '3 hours'),
      ('Alliansen Inc. sponsors the night market',
       'Free power for every stall on Foundry Row, says Alliansen.',
       E'Alliansen Inc. will cover the power bill for every registered stall at this weekend''s night market.\n\n"We give back to the streets that built us," a spokesperson said. Stall holders must register their game ID at the Alliansen booth.',
       kestrel, now() - interval '2 hours'),
      ('Curfew patrols extended in South Central',
       'Security doubles patrols after three reported data leaks.',
       E'Security will run double patrols between the second and fourth bell until further notice.\n\nCitizens are reminded to carry their ID chip at all times.',
       kestrel, now() - interval '40 minutes');
  end if;

  if not exists (select 1 from public.messages) and rook is not null and kestrel is not null then
    insert into public.messages (sender_id, recipient_id, body, created_at, read_at) values
      (rook, kestrel, 'You still owe me for the Spire run.', now() - interval '50 minutes', now() - interval '45 minutes'),
      (kestrel, rook, 'Noodles count as payment. Come by after the second bell.', now() - interval '30 minutes', null),
      (null, rook, 'NODE NOTICE: scheduled maintenance at the fourth bell. Save your work.', now() - interval '20 minutes', null);
    if vex is not null then
      insert into public.messages (sender_id, recipient_id, body, created_at) values
        (vex, rook, 'Saw you at the service door again. Want to explain?', now() - interval '10 minutes');
    end if;
  end if;

  -- One sample transfer so the wallet history is not empty.
  if not exists (select 1 from public.ledger where kind = 'transfer') and rook is not null and kestrel is not null then
    perform set_config('request.jwt.claims', json_build_object('sub', rook)::text, true);
    perform public.send_credits('kestrel', 40, 'Two bowls, extra chili');
  end if;
end;
$$;
