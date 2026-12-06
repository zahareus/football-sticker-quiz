-- 036 checks. Dry run = the migration text with its final COMMIT replaced by this file (run_036_dry.sh does it):
-- this DO block always raises, so the whole transaction (function + backfill + test users) is rolled back.
-- Success = error text starting with 'ALL_OK'.
SET LOCAL statement_timeout = '15s';
DO $test$
DECLARE
  fails text := ''; n int := 0; v_name text;
  a uuid := gen_random_uuid(); b uuid := gen_random_uuid(); c uuid := gen_random_uuid();
  d uuid := gen_random_uuid(); e uuid := gen_random_uuid(); f uuid := gen_random_uuid(); v uuid := gen_random_uuid();
  nick text := '^[A-Z][a-z]+ [A-Z][a-z]+$';
BEGIN
  -- 1 backfill: no 3.0 sign-in keeps an untouched 035 nickname when it has a usable Google name
  n := n + 1;
  IF EXISTS (SELECT 1 FROM auth.users u JOIN public.profiles p ON p.id = u.id
              WHERE u.created_at >= '2026-12-01' AND p.display_name ~ nick AND p.display_name = p.username
                AND p.handle IS NULL AND coalesce(u.raw_user_meta_data->>'full_name', '') <> ''
                AND p.display_name <> btrim(u.raw_user_meta_data->>'full_name')) THEN fails := fails || ' 1'; END IF;

  -- test users: GoTrue-like inserts
  INSERT INTO auth.users (id, instance_id, aud, role, email, raw_app_meta_data, raw_user_meta_data, created_at, updated_at) VALUES
    (a, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't036a@example.invalid', '{"provider":"google"}',
       '{"full_name":"  Real Person  ","avatar_url":"https://lh3.googleusercontent.com/a/t036"}', now(), now()),
    (b, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't036b@example.invalid', '{"provider":"google"}',
       '{"full_name":"Bob <script>"}', now(), now()),
    (c, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't036c@example.invalid', '{"provider":"google"}',
       '{"full_name":"Sticker-Hunt Team"}', now(), now()),
    (d, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't036d@example.invalid', '{"provider":"email"}',
       '{}', now(), now()),
    (e, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't036e@example.invalid', '{"provider":"google"}',
       json_build_object('full_name', repeat('x', 41))::jsonb, now(), now()),
    (f, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 't036f@example.invalid', '{"provider":"google"}',
       '{"name":"Only Name"}', now(), now()),
    (v, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'v-t036@virtual.invalid', '{"provider":"email"}',
       '{"full_name":"Virtual 036"}', now(), now());

  -- 2 Google name, trimmed, in both fields + Google photo (028)
  n := n + 1;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = a AND display_name = 'Real Person' AND username = 'Real Person'
                   AND avatar_url = 'https://lh3.googleusercontent.com/a/t036') THEN fails := fails || ' 2'; END IF;
  -- 3 markup in the Google name → nickname
  n := n + 1; SELECT display_name INTO v_name FROM public.profiles WHERE id = b;
  IF v_name IS NULL OR v_name !~ nick THEN fails := fails || ' 3'; END IF;
  -- 4 a name that reads as the site → nickname
  n := n + 1; SELECT display_name INTO v_name FROM public.profiles WHERE id = c;
  IF v_name IS NULL OR v_name !~ nick THEN fails := fails || ' 4'; END IF;
  -- 5 no name at all → nickname
  n := n + 1; SELECT display_name INTO v_name FROM public.profiles WHERE id = d;
  IF v_name IS NULL OR v_name !~ nick THEN fails := fails || ' 5'; END IF;
  -- 6 41 chars → nickname
  n := n + 1; SELECT display_name INTO v_name FROM public.profiles WHERE id = e;
  IF v_name IS NULL OR v_name !~ nick THEN fails := fails || ' 6'; END IF;
  -- 7 only "name" (no full_name) is used
  n := n + 1;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = f AND display_name = 'Only Name') THEN fails := fails || ' 7'; END IF;
  -- 8 virtual author still skipped
  n := n + 1;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE id = v) THEN fails := fails || ' 8'; END IF;
  -- 9 helpers still closed to clients
  n := n + 1;
  IF has_function_privilege('anon', 'public.handle_new_user()', 'EXECUTE')
     OR has_function_privilege('authenticated', 'public.handle_new_user()', 'EXECUTE') THEN fails := fails || ' 9'; END IF;

  -- 10 backfill touched exactly one real profile (the 03.12 member), nobody else
  n := n + 1;
  IF (SELECT count(*) FROM public.profiles WHERE updated_at = now() AND id NOT IN (a, b, c, d, e, f, v)) <> 1 THEN
    fails := fails || ' 10'; END IF;

  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK % checks - rolled back', n;
  ELSE RAISE EXCEPTION 'FAIL:% of % - rolled back', fails, n; END IF;
END $test$;
