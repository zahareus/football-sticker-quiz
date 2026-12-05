-- 035 dry run: the whole migration + checks in ONE DO block that always raises → everything rolled back.
-- Success = error text starting with 'ALL_OK'. After applying 035 for real, run only the CHECKS part (drop the DDL).
SET lock_timeout = '2s';
SET statement_timeout = '15s';
DO $test$
DECLARE
  n int := 0; fails text := ''; v_p public.profiles;
  v_real uuid := gen_random_uuid(); v_virt uuid := gen_random_uuid(); v_dup uuid := gen_random_uuid();
  v_missing_before int; v_missing_after int;
BEGIN
  SELECT count(*) INTO v_missing_before FROM auth.users u
   WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id)
     AND coalesce(u.email, '') NOT LIKE 'v-%@virtual.invalid' AND coalesce(u.raw_app_meta_data->>'virtual', '') <> 'true';

  -- ===== DDL (same as 035) =====
  EXECUTE $f$
    CREATE FUNCTION public.random_nickname() RETURNS text LANGUAGE sql VOLATILE SET search_path = '' AS $b$
      SELECT (ARRAY['Fast','Quick','Happy','Silent','Blue','Red','Green','Golden','Iron','Clever','Brave','Wise',
                    'Lucky','Shiny','Dark','Light','Great','Tiny','Magic'])[1 + floor(random() * 19)::int]
          || ' ' ||
             (ARRAY['Fox','Wolf','Mouse','Tiger','Car','Tree','Eagle','Lion','Shark','Puma','Star','Moon','Sun',
                    'River','Stone','Blade','Bear','Horse','Ship'])[1 + floor(random() * 19)::int];
    $b$ $f$;
  EXECUTE $f$
    CREATE FUNCTION public.handle_new_user() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $b$
    DECLARE v_nick text;
    BEGIN
      IF NEW.email LIKE 'v-%@virtual.invalid' OR coalesce(NEW.raw_app_meta_data->>'virtual', '') = 'true' THEN RETURN NEW; END IF;
      BEGIN
        v_nick := public.random_nickname();
        INSERT INTO public.profiles (id, username, display_name, updated_at) VALUES (NEW.id, v_nick, v_nick, now())
        ON CONFLICT (id) DO NOTHING;
      EXCEPTION WHEN others THEN
        RAISE WARNING 'handle_new_user: no profile for %: %', NEW.id, SQLERRM;
      END;
      RETURN NEW;
    END $b$ $f$;
  EXECUTE 'REVOKE ALL ON FUNCTION public.random_nickname() FROM PUBLIC, anon, authenticated';
  EXECUTE 'REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated';
  EXECUTE 'CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user()';
  INSERT INTO public.profiles (id, username, display_name, updated_at)
  SELECT id, nick, nick, now() FROM (
    SELECT u.id, public.random_nickname() AS nick FROM auth.users u
     WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id)
       AND coalesce(u.email, '') NOT LIKE 'v-%@virtual.invalid' AND coalesce(u.raw_app_meta_data->>'virtual', '') <> 'true') m
  ON CONFLICT (id) DO NOTHING;

  -- ===== CHECKS =====
  -- 1 backfill closed every gap
  SELECT count(*) INTO v_missing_after FROM auth.users u
   WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id)
     AND coalesce(u.email, '') NOT LIKE 'v-%@virtual.invalid' AND coalesce(u.raw_app_meta_data->>'virtual', '') <> 'true';
  n := n + 1; IF v_missing_after <> 0 THEN fails := fails || ' 1'; END IF;

  -- 2 a Google sign-in gets a nickname profile + the Google photo (028 trigger), not the real name
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES (v_real, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't035-real@example.invalid',
          '{"provider":"google","providers":["google"]}',
          '{"full_name":"Real Person","avatar_url":"https://lh3.googleusercontent.com/a/test035"}', now(), now());
  SELECT * INTO v_p FROM public.profiles WHERE id = v_real;
  n := n + 1; IF v_p.id IS NULL OR v_p.display_name !~ '^[A-Z][a-z]+ [A-Z][a-z]+$' OR v_p.username <> v_p.display_name
                 OR v_p.display_name = 'Real Person' THEN fails := fails || ' 2a'; END IF;
  n := n + 1; IF v_p.avatar_url IS DISTINCT FROM 'https://lh3.googleusercontent.com/a/test035' THEN fails := fails || ' 2b'; END IF;
  n := n + 1; IF v_p.can_upload OR v_p.can_edit OR v_p.handle IS NOT NULL OR v_p.karma <> 0 THEN fails := fails || ' 2c'; END IF;

  -- 3 the new member can now save things (update_profile, create_collection) as themselves
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_real, 'role', 'authenticated')::text, true);
  BEGIN
    PERFORM public.update_profile('Tester 035', NULL);
  EXCEPTION WHEN others THEN fails := fails || ' 3a(' || SQLERRM || ')'; END;
  n := n + 1; IF (SELECT display_name FROM public.profiles WHERE id = v_real) IS DISTINCT FROM 'Tester 035' THEN fails := fails || ' 3a'; END IF;
  PERFORM set_config('request.jwt.claims', NULL, true);

  -- 4 a virtual author gets NO automatic profile (its creator inserts one with a handle, no conflict)
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES (v_virt, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'v-t035@virtual.invalid',
          '{"provider":"email","providers":["email"]}', '{"full_name":"Virtual 035"}', now(), now());
  UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"virtual":true}' WHERE id = v_virt; -- GoTrue: separate UPDATE
  n := n + 1; IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_virt) THEN fails := fails || ' 4a'; END IF;
  BEGIN
    INSERT INTO public.profiles (id, display_name, handle, username) VALUES (v_virt, 'Virtual 035', 't035_virtual', 't035_virtual');
  EXCEPTION WHEN others THEN fails := fails || ' 4b(' || SQLERRM || ')'; END;
  n := n + 1;

  -- 5 a profile that exists first is left alone (ON CONFLICT)
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES (v_dup, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't035-dup@example.invalid',
          '{"provider":"email"}', '{}', now(), now());
  UPDATE public.profiles SET display_name = 'Kept 035' WHERE id = v_dup;
  INSERT INTO public.profiles (id, display_name) VALUES (v_dup, 'Other') ON CONFLICT (id) DO NOTHING;
  n := n + 1; IF (SELECT display_name FROM public.profiles WHERE id = v_dup) <> 'Kept 035' THEN fails := fails || ' 5'; END IF;

  -- 6 anon/authenticated cannot call the helpers
  n := n + 1; IF has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE')
                 OR has_function_privilege('authenticated', 'public.random_nickname()', 'EXECUTE') THEN fails := fails || ' 6'; END IF;

  IF fails = '' THEN
    RAISE EXCEPTION 'ALL_OK % checks (missing profiles before: %, after: %) - rolled back', n, v_missing_before, v_missing_after;
  ELSE
    RAISE EXCEPTION 'FAIL:% of % - rolled back', fails, n;
  END IF;
END $test$;
