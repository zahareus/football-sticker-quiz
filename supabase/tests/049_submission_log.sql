-- 049 checks: one DO block that always raises (rolled back). Success = 'ALL_OK n/n'.
-- Dry run: send "BEGIN; <049 without COMMIT>; <this file>" in ONE query → everything is rolled back, the queued
-- Telegram requests too (pg_net sends only committed rows).
-- auth.uid() is faked with request.jwt.claims. Parallel calls are out of scope: they can still pass 20 by a few, as before.
DO $test$
DECLARE
  v_owner  uuid := (SELECT user_id FROM public.owners LIMIT 1);
  v_virt   uuid := (SELECT user_id FROM public.virtual_authors LIMIT 1);
  v_member uuid := (SELECT p.id FROM public.profiles p
                     WHERE NOT EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = p.id)
                       AND NOT EXISTS (SELECT 1 FROM public.virtual_authors v WHERE v.user_id = p.id) LIMIT 1);
  v_club   bigint := (SELECT id FROM public.clubs ORDER BY id LIMIT 1);
  v_p      text := 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/';
  v_a      text := v_p || 'pending/' || v_member || '/t049_a.jpg';
  v_b      text := v_p || 'pending/' || v_member || '/t049_b.jpg';
  v_bell   bigint;
  r public.stickers; r2 public.stickers;
  n int := 0; fails text := ''; ok boolean;
BEGIN
  INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES
    ('stickers-pending', 'pending/' || v_member || '/t049_a.jpg', v_member::text),
    ('stickers-pending', 'pending/' || v_member || '/t049_b.jpg', v_member::text),
    ('stickers-pending', 'pending/' || v_owner  || '/t049_o.jpg', v_owner::text);
  DELETE FROM public.sticker_submissions WHERE author_id = v_member;  -- start from zero (rolled back)
  v_bell := (SELECT count(*) FROM public.notifications WHERE kind = 'review_new' AND user_id = v_owner);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);

  -- 1 submit + withdraw of one photo, 19 times: every pass is counted though the rows are gone
  FOR i IN 1..19 LOOP
    r := public.submit_sticker(v_club, v_a, 1::smallint);
    PERFORM public.withdraw_sticker(r.id);
  END LOOP;
  n := n + 1; IF (SELECT count(*) FROM public.sticker_submissions WHERE author_id = v_member) <> 19 THEN fails := fails || ' 1'; END IF;
  -- 2 the 20th still goes through
  r := public.submit_sticker(v_club, v_a, 1::smallint);
  n := n + 1; IF r.status <> 'pending' OR r.author_id <> v_member THEN fails := fails || ' 2'; END IF;
  -- 3 a retry of the 20th gets its row and is not counted again
  r2 := public.submit_sticker(v_club, v_a, 1::smallint);
  n := n + 1; IF r2.id <> r.id OR (SELECT count(*) FROM public.sticker_submissions WHERE author_id = v_member) <> 20 THEN fails := fails || ' 3'; END IF;
  -- 4 the 21st → refused
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_b, 1::smallint); EXCEPTION WHEN program_limit_exceeded THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 4'; END IF;
  -- 5 withdraw does not free a slot
  PERFORM public.withdraw_sticker(r.id);
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_a, 1::smallint); EXCEPTION WHEN program_limit_exceeded THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 5'; END IF;
  -- 6 the owner's bell rang 20 times, no more
  n := n + 1; IF (SELECT count(*) FROM public.notifications WHERE kind = 'review_new' AND user_id = v_owner) - v_bell <> 20 THEN fails := fails || ' 6'; END IF;
  -- 7 a day later the member may add again
  UPDATE public.sticker_submissions SET created_at = now() - interval '25 hours' WHERE author_id = v_member;
  n := n + 1; IF (public.submit_sticker(v_club, v_a, 1::smallint)).status <> 'pending' THEN fails := fails || ' 7'; END IF;

  -- 8 the owner: no limit, nothing in the log
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  FOR i IN 1..21 LOOP
    r := public.submit_sticker(v_club, v_p || 'pending/' || v_owner || '/t049_o.jpg', 1::smallint);
    PERFORM public.withdraw_sticker(r.id);
  END LOOP;
  n := n + 1; IF EXISTS (SELECT 1 FROM public.sticker_submissions WHERE author_id = v_owner) THEN fails := fails || ' 8'; END IF;
  -- 9 a virtual author (Act as): the same
  IF v_virt IS NOT NULL THEN
    INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES ('stickers-pending', 'pending/' || v_virt || '/t049_v.jpg', v_owner::text);
    FOR i IN 1..21 LOOP
      r := public.submit_sticker(v_club, v_p || 'pending/' || v_virt || '/t049_v.jpg', 1::smallint, p_act_as => v_virt);
      PERFORM public.withdraw_sticker(r.id, v_virt);
    END LOOP;
    n := n + 1; IF EXISTS (SELECT 1 FROM public.sticker_submissions WHERE author_id = v_virt) THEN fails := fails || ' 9'; END IF;
  END IF;

  -- 10 clients cannot touch the log
  n := n + 1; IF has_table_privilege('anon', 'public.sticker_submissions', 'SELECT, INSERT, UPDATE, DELETE')
              OR has_table_privilege('authenticated', 'public.sticker_submissions', 'SELECT, INSERT, UPDATE, DELETE') THEN fails := fails || ' 10'; END IF;

  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n;
  ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $test$;
