-- 021 check: a 'pending' sticker is invisible to the five old RPCs; an approved one still
-- works. One DO block that always ends in an exception -> everything is rolled back.
-- Success = error text starting with 'ALL_OK'. Run via Management API (postgres).
DO $$
DECLARE
  v_ok   bigint := (SELECT id FROM public.stickers WHERE status = 'approved' AND active ORDER BY id LIMIT 1);
  v_ok2  bigint := (SELECT id FROM public.stickers WHERE status = 'approved' AND active ORDER BY id DESC LIMIT 1);
  v_pend bigint;
  j json; n int := 0; fails text := ''; i int; seen boolean := false;
  q0 int; v0 int;
BEGIN
  INSERT INTO public.stickers (club_id, image_url, difficulty, status, approved_at, games)
  SELECT club_id, image_url || '?t021', difficulty, 'pending', NULL, 0 FROM public.stickers WHERE id = v_ok
  RETURNING id INTO v_pend;

  -- 1 get_sticker_rank: pending -> not found, approved -> rank
  n := n + 1; IF (public.get_sticker_rank(v_pend::int) ->> 'error') IS NULL THEN fails := fails || ' 1'; END IF;
  n := n + 1; IF (public.get_sticker_rank(v_ok::int) ->> 'rank') IS NULL THEN fails := fails || ' 2'; END IF;
  -- 3 submit_vote with a pending sticker -> not found; approved pair -> ok
  n := n + 1; IF (public.submit_vote('t021_check', v_ok::int, v_pend::int, v_ok::int) ->> 'ok')::boolean THEN fails := fails || ' 3'; END IF;
  n := n + 1; IF NOT (public.submit_vote('t021_check', v_ok::int, v_ok2::int, v_ok::int) ->> 'ok')::boolean THEN fails := fails || ' 4'; END IF;
  -- 5 record_quiz_answer / increment_sticker_views do not touch the pending row
  PERFORM public.record_quiz_answer(v_pend::int, true);
  PERFORM public.increment_sticker_views(ARRAY[v_pend::int, v_ok::int]);
  SELECT quiz_shown_count, view_count INTO q0, v0 FROM public.stickers WHERE id = v_pend;
  n := n + 1; IF coalesce(q0, 0) <> 0 OR v0 <> 0 THEN fails := fails || ' 5'; END IF;
  -- 6 approved row still counted
  n := n + 1; IF (SELECT view_count FROM public.stickers WHERE id = v_ok) < 1 THEN fails := fails || ' 6'; END IF;
  -- 7 get_battle_pair never returns the pending sticker (it has games=0, the most favoured case)
  FOR i IN 1..60 LOOP
    j := public.get_battle_pair('t021_check_' || i);
    IF (j -> 'sticker_a' ->> 'id')::bigint = v_pend OR (j -> 'sticker_b' ->> 'id')::bigint = v_pend THEN seen := true; END IF;
  END LOOP;
  n := n + 1; IF seen OR j ->> 'error' IS NOT NULL THEN fails := fails || ' 7'; END IF;

  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n;
  ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $$;
