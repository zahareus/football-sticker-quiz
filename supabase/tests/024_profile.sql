-- 024 check: one DO block that always raises, so everything is rolled back. Success = 'ALL_OK'.
DO $$
DECLARE
  v_member uuid := (SELECT p.id FROM public.profiles p
                     WHERE NOT EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = p.id) LIMIT 1);
  v_cc text := (SELECT code FROM public.countries ORDER BY code LIMIT 1);
  n int := 0; fails text := ''; ok boolean; v_p public.profiles;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  -- 1 good edit
  PERFORM public.update_profile('  Lena M. ', lower(v_cc));
  SELECT * INTO v_p FROM public.profiles WHERE id = v_member;
  n := n + 1; IF NOT (v_p.display_name = 'Lena M.' AND v_p.country = v_cc) THEN fails := fails || ' 1'; END IF;
  -- 2 empty / long / markup name refused
  n := n + 1; ok := false; BEGIN PERFORM public.update_profile('', NULL); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 2a'; END IF;
  ok := false; BEGIN PERFORM public.update_profile(repeat('x', 41), NULL); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 2b'; END IF;
  ok := false; BEGIN PERFORM public.update_profile('<b>x', NULL); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 2c'; END IF;
  ok := false; BEGIN PERFORM public.update_profile('Stick' || chr(8203) || 'erHunt', NULL); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 2d'; END IF;
  ok := false; BEGIN PERFORM public.update_profile('Sticker Hunt team', NULL); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 2e'; END IF;
  -- 3 unknown country refused, NULL clears
  n := n + 1; ok := false; BEGIN PERFORM public.update_profile('Lena', 'ZZZ'); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 3a'; END IF;
  PERFORM public.update_profile('Lena', NULL);
  IF (SELECT country FROM public.profiles WHERE id = v_member) IS NOT NULL THEN fails := fails || ' 3b'; END IF;
  -- 4 act_as a real member refused
  n := n + 1; ok := false;
  BEGIN PERFORM public.update_profile('X', NULL, (SELECT id FROM public.profiles WHERE id <> v_member LIMIT 1));
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 4'; END IF;
  -- 5 my_stickers returns only non-approved own rows
  n := n + 1; IF EXISTS (SELECT 1 FROM public.my_stickers() WHERE status = 'approved') THEN fails := fails || ' 5'; END IF;

  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n; ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $$;
