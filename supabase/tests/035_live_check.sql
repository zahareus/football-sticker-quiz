-- 035 live check (after apply): real trigger, GoTrue order, everything rolled back. Success = 'ALL_OK'.
SET lock_timeout = '2s';
SET statement_timeout = '15s';
DO $test$
DECLARE n int := 0; fails text := ''; v_p public.profiles;
  v_real uuid := gen_random_uuid(); v_virt uuid := gen_random_uuid();
BEGIN
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES (v_real, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't035-live@example.invalid',
          '{"provider":"google","providers":["google"]}',
          '{"full_name":"Real Person","avatar_url":"https://lh3.googleusercontent.com/a/test035"}', now(), now());
  SELECT * INTO v_p FROM public.profiles WHERE id = v_real;
  n := n + 1; IF v_p.id IS NULL OR v_p.display_name !~ '^[A-Z][a-z]+ [A-Z][a-z]+$' OR v_p.display_name = 'Real Person' THEN fails := fails || ' 1'; END IF;
  n := n + 1; IF v_p.avatar_url IS DISTINCT FROM 'https://lh3.googleusercontent.com/a/test035' THEN fails := fails || ' 2'; END IF;
  n := n + 1; IF v_p.can_upload OR v_p.can_edit THEN fails := fails || ' 3'; END IF;
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_real, 'role', 'authenticated')::text, true);
  BEGIN PERFORM public.update_profile('Tester 035', NULL); EXCEPTION WHEN others THEN fails := fails || ' 4(' || SQLERRM || ')'; END;
  n := n + 1;
  PERFORM set_config('request.jwt.claims', NULL, true);
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  VALUES (v_virt, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'v-t035live@virtual.invalid',
          '{"provider":"email","providers":["email"]}', '{}', now(), now());
  UPDATE auth.users SET raw_app_meta_data = raw_app_meta_data || '{"virtual":true}' WHERE id = v_virt;
  n := n + 1; IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v_virt) THEN fails := fails || ' 5'; END IF;
  BEGIN INSERT INTO public.profiles (id, display_name, handle, username) VALUES (v_virt, 'V', 't035_live', 't035_live');
  EXCEPTION WHEN others THEN fails := fails || ' 6(' || SQLERRM || ')'; END;
  n := n + 1;
  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK % checks - rolled back', n; ELSE RAISE EXCEPTION 'FAIL:% of % - rolled back', fails, n; END IF;
END $test$;
