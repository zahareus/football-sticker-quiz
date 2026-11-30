-- 020 owner-path check. Runs as ONE DO block that always ends in an exception, so every
-- row it creates is rolled back: no test sticker ever becomes visible or reaches
-- reconcile/generation. Success = error text starting with 'ALL_OK'.
-- Run via Management API (postgres). auth.uid() is faked with request.jwt.claims.
DO $$
DECLARE
  v_owner uuid := (SELECT user_id FROM public.owners LIMIT 1);
  v_club  bigint := (SELECT id FROM public.clubs ORDER BY id LIMIT 1);
  v_base  text := 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/t020/';
  v_hash  text := repeat('ab', 32);
  r public.stickers; r2 public.stickers;
  n int := 0; fails text := '';
  ok boolean;
BEGIN
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);

  -- 1 good submission: approved, author = owner
  r := public.submit_sticker(v_club, v_base || 'a.jpg', 2::smallint, ' Lisbon ', 38.7, -9.1, '2026-11-01', v_hash);
  n := n + 1; IF NOT (r.status = 'approved' AND r.author_id = v_owner AND r.approved_at IS NOT NULL
                      AND r.location = 'Lisbon' AND r.photo_hash = v_hash) THEN fails := fails || ' 1'; END IF;
  -- 2 retry with the same image_url returns the same sticker
  r2 := public.submit_sticker(v_club, v_base || 'a.jpg', 2::smallint);
  n := n + 1; IF r2.id <> r.id THEN fails := fails || ' 2'; END IF;
  -- 3 same photo, other url -> 23505 naming the sticker
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_base || 'b.jpg', 2::smallint, p_photo_hash => v_hash);
  EXCEPTION WHEN unique_violation THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 3'; END IF;
  -- 4 foreign url rejected
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, 'https://evil.example/x.jpg', 2::smallint);
  EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 4'; END IF;
  -- 5 path traversal rejected
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_base || '../x.jpg', 2::smallint);
  EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 5'; END IF;
  -- 6 difficulty out of range
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_base || 'c.jpg', 4::smallint);
  EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 6'; END IF;
  -- 7 unknown club
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(-1, v_base || 'd.jpg', 1::smallint);
  EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 7'; END IF;
  -- 8 half coordinates
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_base || 'e.jpg', 1::smallint, NULL, 10, NULL);
  EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 8'; END IF;
  -- 9 act_as a real (non-virtual) user is refused
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_base || 'f.jpg', 1::smallint,
                  p_act_as => (SELECT id FROM public.profiles WHERE id <> v_owner LIMIT 1));
  EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 9'; END IF;

  -- 10 retry of the same image_url acting as someone else -> 23505, not the other row
  -- (no virtual author exists yet; fake one inside this rolled-back block)
  n := n + 1; ok := false;
  INSERT INTO public.virtual_authors (user_id, created_by)
    SELECT id, v_owner FROM public.profiles WHERE id <> v_owner LIMIT 1;
  BEGIN PERFORM public.submit_sticker(v_club, v_base || 'a.jpg', 2::smallint,
                  p_act_as => (SELECT user_id FROM public.virtual_authors LIMIT 1));
  EXCEPTION WHEN unique_violation THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 10'; END IF;

  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n;
  ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $$;
