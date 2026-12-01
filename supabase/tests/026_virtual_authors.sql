-- 026 check: one DO block that always raises (rolled back). Success = 'ALL_OK'. Covers 009 current_actor rules too.
DO $$
DECLARE
  v_owner uuid := (SELECT user_id FROM public.owners LIMIT 1);
  v_member uuid := (SELECT p.id FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = p.id) LIMIT 1);
  v_virt uuid := gen_random_uuid();
  n int := 0; fails text := ''; ok boolean;
BEGIN
  INSERT INTO auth.users (id, email, aud, role) VALUES (v_virt, 'v-t026@virtual.invalid', 'authenticated', 'authenticated');
  INSERT INTO public.profiles (id, display_name, handle) VALUES (v_virt, 'Test Traveller', 't026');
  INSERT INTO public.virtual_authors (user_id, created_by) VALUES (v_virt, v_owner);
  -- 1 member: list refused; acting as the virtual author refused
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  n := n + 1; ok := false; BEGIN PERFORM * FROM public.virtual_authors_list(); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 1a'; END IF;
  ok := false; BEGIN PERFORM public.update_profile('X', NULL, v_virt); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 1b'; END IF;
  -- 2 owner: sees the author; acts as them (update_profile edits the virtual profile, not the owner's)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.virtual_authors_list() WHERE id = v_virt AND stickers = 0) THEN fails := fails || ' 2a'; END IF;
  PERFORM public.update_profile('Lisbon Walker', 'PRT', v_virt);
  IF (SELECT display_name FROM public.profiles WHERE id = v_virt) <> 'Lisbon Walker' THEN fails := fails || ' 2b'; END IF;
  -- 3 owner acting as a REAL member: refused (never a silent write as someone real)
  n := n + 1; ok := false; BEGIN PERFORM public.update_profile('X', NULL, v_member); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 3'; END IF;
  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n; ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $$;
