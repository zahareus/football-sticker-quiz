-- 052 check (a club of England, Scotland or Wales; run 025 too): one DO block that always raises (rolled back; pg_net only queues rows, so no webhook goes out). Success = 'ALL_OK'.
DO $$
DECLARE
  v_owner uuid := (SELECT user_id FROM public.owners LIMIT 1);
  v_member uuid := (SELECT p.id FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = p.id) LIMIT 1);
  v_club bigint := (SELECT id FROM public.clubs WHERE name ~ '^\U0001F3F4[\U000E0020-\U000E007F]+ ' ORDER BY id LIMIT 1);
  v_flag text := (SELECT substring(name from '^(\U0001F3F4[\U000E0020-\U000E007F]+)') FROM public.clubs WHERE id = v_club);
  v_icon text := 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/icons/club_1_2.webp';
  q0 bigint := (SELECT count(*) FROM net.http_request_queue);
  n int := 0; fails text := ''; ok boolean; c public.clubs;
BEGIN
  -- 1 member refused
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  n := n + 1; ok := false; BEGIN PERFORM public.update_club(v_club, 'X Club', NULL, NULL); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 1'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  -- 2 good edit: flag kept (the form sends the name without it), description and icon saved, webhook queued
  PERFORM public.update_club(v_club, ' Test Club ', E'Line one.\nLine two.', v_icon);
  SELECT * INTO c FROM public.clubs WHERE id = v_club;
  n := n + 1; IF NOT (c.name = v_flag || ' Test Club' AND c.description = E'Line one.\nLine two.' AND c.icon_url = v_icon) THEN fails := fails || ' 2'; END IF;
  n := n + 1; IF (SELECT count(*) FROM net.http_request_queue) <= q0 THEN fails := fails || ' 2w'; END IF;
  -- 3 bad name / description / icon refused
  n := n + 1;
  ok := false; BEGIN PERFORM public.update_club(v_club, 'x', NULL, NULL); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 3a'; END IF;
  ok := false; BEGIN PERFORM public.update_club(v_club, '<b>Club', NULL, NULL); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 3b'; END IF;
  ok := false; BEGIN PERFORM public.update_club(v_club, 'Club', '<script>', NULL); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 3c'; END IF;
  ok := false; BEGIN PERFORM public.update_club(v_club, 'Club', repeat('a', 601), NULL); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 3d'; END IF;
  ok := false; BEGIN PERFORM public.update_club(v_club, 'Club', NULL, 'https://evil.example/x.png'); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 3e'; END IF;
  ok := false; BEGIN PERFORM public.update_club(v_club, 'Club', NULL, replace(v_icon, 'icons/', 'club_1/')); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 3f'; END IF;
  -- 4 empty description and icon clear them; a pasted flag is not doubled
  PERFORM public.update_club(v_club, v_flag || ' Test Club', '  ', NULL);
  n := n + 1; IF (SELECT name <> v_flag || ' Test Club' OR description IS NOT NULL OR icon_url IS NOT NULL FROM public.clubs WHERE id = v_club) THEN fails := fails || ' 4'; END IF;
  -- 5 unknown club
  n := n + 1; ok := false; BEGIN PERFORM public.update_club(-1, 'Club', NULL, NULL); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 5'; END IF;
  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n; ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $$;
