-- Test for 009. Run via Management API (role postgres). One DO block that always ends in
-- RAISE EXCEPTION, so every write inside is rolled back and the result comes back as the
-- error text. Expected: "009 RESULT: N/N ok" with no FAIL.
DO $$
DECLARE
  r text := '';
  ok int := 0; total int := 0;
  owner_id uuid := (SELECT user_id FROM public.owners LIMIT 1);
  fake_virtual uuid := (SELECT id FROM public.profiles WHERE NOT coalesce(can_edit,false) ORDER BY id LIMIT 1);
  real_user uuid := (SELECT id FROM public.profiles WHERE NOT coalesce(can_edit,false) ORDER BY id DESC LIMIT 1);
  got uuid;
BEGIN
  -- mark one existing non-owner profile as virtual (rolled back at the end)
  INSERT INTO public.virtual_authors(user_id, created_by) VALUES (fake_virtual, owner_id);

  -- owner acting as virtual -> virtual
  PERFORM set_config('request.jwt.claims', json_build_object('sub', owner_id, 'role','authenticated')::text, true);
  got := public.current_actor(fake_virtual); total := total+1;
  IF got = fake_virtual THEN ok := ok+1; ELSE r := r || ' FAIL owner->virtual;'; END IF;

  -- owner acting as a real (non-virtual) user -> error
  total := total+1;
  BEGIN got := public.current_actor(real_user); r := r || ' FAIL owner->real user allowed;';
  EXCEPTION WHEN insufficient_privilege THEN ok := ok+1; END;

  -- owner without act_as -> owner
  got := public.current_actor(NULL); total := total+1;
  IF got = owner_id THEN ok := ok+1; ELSE r := r || ' FAIL owner->null;'; END IF;

  -- non-owner trying to act as virtual -> himself
  PERFORM set_config('request.jwt.claims', json_build_object('sub', real_user, 'role','authenticated')::text, true);
  total := total+1;
  BEGIN got := public.current_actor(fake_virtual); r := r || ' FAIL non-owner->virtual allowed;';
  EXCEPTION WHEN insufficient_privilege THEN ok := ok+1; END;
  got := public.current_actor(NULL); total := total+1;
  IF got = real_user THEN ok := ok+1; ELSE r := r || ' FAIL non-owner->null;'; END IF;

  -- anonymous -> error
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  total := total+1;
  BEGIN got := public.current_actor(NULL); r := r || ' FAIL anon allowed;';
  EXCEPTION WHEN insufficient_privilege THEN ok := ok+1; END;

  -- privileges
  total := total+1; IF NOT has_table_privilege('authenticated','public.owners','SELECT') AND NOT has_table_privilege('anon','public.owners','SELECT') THEN ok := ok+1; ELSE r := r || ' FAIL owners readable;'; END IF;
  total := total+1; IF NOT has_table_privilege('authenticated','public.virtual_authors','SELECT') AND NOT has_table_privilege('anon','public.virtual_authors','SELECT') THEN ok := ok+1; ELSE r := r || ' FAIL virtual_authors readable;'; END IF;
  total := total+1; IF NOT has_function_privilege('authenticated','public.current_actor(uuid)','EXECUTE') AND NOT has_function_privilege('anon','public.current_actor(uuid)','EXECUTE') THEN ok := ok+1; ELSE r := r || ' FAIL current_actor callable;'; END IF;
  total := total+1; IF NOT has_column_privilege('authenticated','public.profiles','handle','UPDATE') AND NOT has_column_privilege('authenticated','public.profiles','karma','UPDATE') AND NOT has_column_privilege('authenticated','public.profiles','can_edit','UPDATE') THEN ok := ok+1; ELSE r := r || ' FAIL new columns writable;'; END IF;
  total := total+1; IF has_column_privilege('anon','public.profiles','handle','SELECT') THEN ok := ok+1; ELSE r := r || ' FAIL handle not public;'; END IF;
  total := total+1; IF (SELECT count(*) FROM public.profiles WHERE handle IS NULL) = 0 AND (SELECT count(*) FROM public.owners) = 1 THEN ok := ok+1; ELSE r := r || ' FAIL backfill/owner;'; END IF;

  RAISE EXCEPTION '009 RESULT: %/% ok%', ok, total, r;
END $$;
