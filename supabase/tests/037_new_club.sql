-- 037 checks: one DO block that always raises (rolled back). Success = 'ALL_OK n/n'.
-- Dry run: send "BEGIN; <037 without COMMIT>; <this file>" in ONE query → everything is rolled back.
-- auth.uid() is faked with request.jwt.claims.
DO $test$
DECLARE
  v_owner uuid := (SELECT user_id FROM public.owners LIMIT 1);
  v_member uuid := (SELECT p.id FROM public.profiles p WHERE NOT EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = p.id) ORDER BY p.id LIMIT 1);
  v_pend text := 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/';
  v_pub text := 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/club_1/t037.jpg';
  v_s1 public.stickers; v_s2 public.stickers; v_approved bigint;
  v_c1 bigint; v_c2 bigint; v_new1 boolean; v_new2 boolean; v_name text; v_any bigint;
  n int := 0; fails text := ''; ok boolean;
BEGIN
  -- search
  n := n + 1; IF public.club_key('🇩🇪 TSV Schmo' || chr(776) || 'lz') <> 'tsv schmolz' THEN fails := fails || ' key'; END IF;
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.search_clubs('schmolz') WHERE name LIKE '%Schm%') THEN fails := fails || ' s1'; END IF;
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.search_clubs('sporitng') WHERE name ILIKE '%sporting%') THEN fails := fails || ' s2'; END IF;
  n := n + 1; IF (SELECT name FROM public.search_clubs('napoli') LIMIT 1) NOT LIKE '%Napoli%' THEN fails := fails || ' s3'; END IF;
  n := n + 1; IF EXISTS (SELECT 1 FROM public.search_clubs('  🇩🇪 ')) THEN fails := fails || ' s4'; END IF;
  n := n + 1; IF (SELECT count(*) FROM public.search_clubs('fc')) > 10 THEN fails := fails || ' s5'; END IF;

  INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES
    ('stickers-pending', 'pending/' || v_owner || '/t037a.jpg', v_owner::text),
    ('stickers-pending', 'pending/' || v_owner || '/t037b.jpg', v_owner::text),
    ('stickers-pending', 'pending/' || v_owner || '/t037c.jpg', v_owner::text);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

  -- submit with a new club → pending, no club, proposal kept (name tidied)
  v_s1 := public.submit_sticker(NULL, v_pend || 'pending/' || v_owner || '/t037a.jpg', 1::smallint,
            p_new_club_name => '  Testclub   Zzq037 ', p_new_club_country => 'PRT');
  n := n + 1; IF v_s1.status <> 'pending' OR v_s1.club_id IS NOT NULL OR v_s1.proposed_club_name <> 'Testclub Zzq037'
                 OR v_s1.proposed_club_country <> 'PRT' THEN fails := fails || ' 1'; END IF;
  v_s2 := public.submit_sticker(NULL, v_pend || 'pending/' || v_owner || '/t037b.jpg', 1::smallint,
            p_new_club_name => 'TESTCLUB zzq037', p_new_club_country => NULL);
  n := n + 1; IF v_s2.club_id IS NOT NULL OR v_s2.proposed_club_country IS NOT NULL THEN fails := fails || ' 2'; END IF;
  -- an existing club still works (old callers: positional args only)
  v_any := (SELECT id FROM public.clubs ORDER BY id LIMIT 1);
  n := n + 1; IF (public.submit_sticker(v_any, v_pend || 'pending/' || v_owner || '/t037c.jpg', 1::smallint)).club_id <> v_any THEN fails := fails || ' 3'; END IF;

  -- refusals
  n := n + 1; ok := false; BEGIN PERFORM public.submit_sticker(NULL, v_pub, 1::smallint, p_new_club_name => 'Abc Fc', p_new_club_country => 'PRT');
    EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 4'; END IF;   -- direct approval needs a club
  n := n + 1; ok := false; BEGIN PERFORM public.submit_sticker(v_any, v_pend || 'x', 1::smallint, p_new_club_name => 'Abc Fc');
    EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 5'; END IF;    -- both
  n := n + 1; ok := false; BEGIN PERFORM public.submit_sticker(NULL, v_pend || 'pending/' || v_owner || '/t037a.jpg', 1::smallint);
    EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 6'; END IF;    -- neither
  n := n + 1; ok := false; BEGIN PERFORM public.submit_sticker(NULL, v_pend || 'pending/' || v_owner || '/t037a.jpg', 1::smallint, p_new_club_name => '<b>x</b>');
    EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 7'; END IF;    -- bad name
  n := n + 1; ok := false; BEGIN PERFORM public.submit_sticker(NULL, v_pend || 'pending/' || v_owner || '/t037a.jpg', 1::smallint, p_new_club_name => 'Abc Fc', p_new_club_country => 'XXX');
    EXCEPTION WHEN no_data_found THEN ok := true; END; IF NOT ok THEN fails := fails || ' 8'; END IF;              -- unknown country
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  n := n + 1; ok := false; BEGIN PERFORM public.submit_sticker(NULL, v_pend || 'pending/' || v_member || '/t.jpg', 1::smallint, p_new_club_name => 'Abc Fc');
    EXCEPTION WHEN insufficient_privilege THEN ok := true; END; IF NOT ok THEN fails := fails || ' 9'; END IF;     -- members still closed (027)

  -- an approved sticker without a club is impossible
  n := n + 1; ok := false; BEGIN UPDATE public.stickers SET status = 'approved' WHERE id = v_s1.id;
    EXCEPTION WHEN check_violation THEN ok := true; END; IF NOT ok THEN fails := fails || ' 10'; END IF;

  -- approval side: create once, reuse for the same name in another case/spacing
  SELECT out_club_id, out_created INTO v_c1, v_new1 FROM public.set_pending_sticker_club(v_s1.id, p_new_name => 'Testclub Zzq037', p_new_country => 'PRT');
  SELECT name INTO v_name FROM public.clubs WHERE id = v_c1;
  n := n + 1; IF NOT v_new1 OR v_name <> (SELECT concat_ws(' ', nullif(btrim(flag), ''), 'Testclub Zzq037') FROM public.countries WHERE code = 'PRT') THEN fails := fails || ' 11'; END IF;
  n := n + 1; IF EXISTS (SELECT 1 FROM public.stickers WHERE id = v_s1.id AND (club_id <> v_c1 OR proposed_club_name IS NOT NULL OR proposed_club_country IS NOT NULL)) THEN fails := fails || ' 12'; END IF;
  SELECT out_club_id, out_created INTO v_c2, v_new2 FROM public.set_pending_sticker_club(v_s2.id, p_new_name => ' testclub  ZZQ037', p_new_country => 'PRT');
  n := n + 1; IF v_new2 OR v_c2 <> v_c1 THEN fails := fails || ' 13'; END IF;
  -- re-pick an existing club for a pending sticker
  SELECT out_club_id INTO v_c2 FROM public.set_pending_sticker_club(v_s2.id, p_club_id => v_any);
  n := n + 1; IF (SELECT club_id FROM public.stickers WHERE id = v_s2.id) <> v_any THEN fails := fails || ' 14'; END IF;
  -- refusals: approved sticker, both/neither, unknown country, bad name
  v_approved := (SELECT id FROM public.stickers WHERE status = 'approved' ORDER BY id LIMIT 1);
  n := n + 1; ok := false; BEGIN PERFORM public.set_pending_sticker_club(v_approved, p_club_id => v_any);
    EXCEPTION WHEN no_data_found THEN ok := true; END; IF NOT ok THEN fails := fails || ' 15'; END IF;
  n := n + 1; ok := false; BEGIN PERFORM public.set_pending_sticker_club(v_s2.id);
    EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 16'; END IF;
  n := n + 1; ok := false; BEGIN PERFORM public.set_pending_sticker_club(v_s2.id, p_new_name => 'Abc Fc', p_new_country => 'XXX');
    EXCEPTION WHEN no_data_found THEN ok := true; END; IF NOT ok THEN fails := fails || ' 17'; END IF;
  n := n + 1; ok := false; BEGIN PERFORM public.set_pending_sticker_club(v_s2.id, p_new_name => 'a"b', p_new_country => 'PRT');
    EXCEPTION WHEN invalid_parameter_value THEN ok := true; END; IF NOT ok THEN fails := fails || ' 18'; END IF;

  -- grants and policies
  n := n + 1; IF has_function_privilege('authenticated', 'public.set_pending_sticker_club(bigint,bigint,text,text)', 'EXECUTE') THEN fails := fails || ' 19'; END IF;
  n := n + 1; IF has_function_privilege('anon', 'public.submit_sticker(bigint,text,smallint,text,double precision,double precision,date,text,uuid,text,text)', 'EXECUTE') THEN fails := fails || ' 20'; END IF;
  n := n + 1; IF (SELECT count(*) FROM pg_policy WHERE polcmd = 'a' AND polrelid IN ('public.clubs'::regclass, 'public.stickers'::regclass)
                   AND pg_get_expr(polwithcheck, polrelid) LIKE '%is_owner()%') <> 2 THEN fails := fails || ' 21'; END IF;

  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n;
  ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $test$;
