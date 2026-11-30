-- 018 check: owner admin RPCs. One DO block that always ends in an exception, so the
-- temporary pending sticker, report, guesses and notification are all rolled back.
-- Success = error text starting with 'ALL_OK'. Run via Management API (postgres);
-- auth.uid() is faked with request.jwt.claims.
DO $$
DECLARE
  v_owner uuid := (SELECT user_id FROM public.owners LIMIT 1);
  v_other uuid := (SELECT id FROM public.profiles WHERE id <> (SELECT user_id FROM public.owners LIMIT 1) ORDER BY id LIMIT 1);
  v_src   bigint := (SELECT id FROM public.stickers ORDER BY id LIMIT 1);
  v_pend bigint; v_rep bigint; r public.stickers;
  n int := 0; fails text := ''; ok boolean;
BEGIN
  INSERT INTO public.stickers (club_id, image_url, difficulty, status, approved_at, author_id)
  SELECT club_id, image_url || '?t018', difficulty, 'pending', NULL, v_other FROM public.stickers WHERE id = v_src
  RETURNING id INTO v_pend;
  INSERT INTO public.reports (sticker_id, user_id, reason) VALUES (v_src, v_other, 'other') RETURNING id INTO v_rep;
  INSERT INTO public.guesses (sticker_id, user_id, new_club_name, confirmed_at) VALUES (v_pend, v_other, 'Test FC', now());
  INSERT INTO public.guesses (sticker_id, user_id, new_club_name) VALUES (v_pend, v_owner, 'Test FC');

  -- non-owner is refused everywhere
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  n := n + 1; ok := false; BEGIN PERFORM * FROM public.admin_queue(); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 1'; END IF;
  n := n + 1; ok := false; BEGIN PERFORM public.reject_sticker(v_pend, 'x'); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 2'; END IF;
  n := n + 1; IF public.is_owner() THEN fails := fails || ' 3'; END IF;

  -- owner
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  n := n + 1; IF NOT public.is_owner() THEN fails := fails || ' 4'; END IF;
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.admin_queue() q WHERE q.id = v_pend) THEN fails := fails || ' 5'; END IF;
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.admin_reports() q WHERE q.id = v_rep) THEN fails := fails || ' 6'; END IF;
  -- empty reason refused
  n := n + 1; ok := false; BEGIN PERFORM public.reject_sticker(v_pend, '  '); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 7'; END IF;
  -- reject: status, reason, reviewer, author notified
  PERFORM public.reject_sticker(v_pend, 'Not a football sticker');
  SELECT * INTO r FROM public.stickers WHERE id = v_pend;
  n := n + 1; IF NOT (r.status = 'rejected' AND r.reject_reason = 'Not a football sticker' AND r.reviewed_by = v_owner
                      AND r.reviewed_at IS NOT NULL AND r.approved_at IS NULL) THEN fails := fails || ' 8'; END IF;
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.notifications WHERE user_id = v_other AND kind = 'sticker_rejected'
                              AND target_key = v_pend::text) THEN fails := fails || ' 9'; END IF;
  -- second reject: not pending any more
  n := n + 1; ok := false; BEGIN PERFORM public.reject_sticker(v_pend, 'again'); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 10'; END IF;
  -- resolve report; bad status; twice
  n := n + 1; ok := false; BEGIN PERFORM public.resolve_report(v_rep, 'deleted'); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 11'; END IF;
  PERFORM public.resolve_report(v_rep, 'dismissed');
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.reports WHERE id = v_rep AND status = 'dismissed'
                              AND resolved_by = v_owner AND resolved_at IS NOT NULL) THEN fails := fails || ' 12'; END IF;
  n := n + 1; ok := false; BEGIN PERFORM public.resolve_report(v_rep, 'resolved'); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 13'; END IF;
  -- hide a guess: sticker has a club, so the confirmation stays (history)
  PERFORM public.hide_guess(v_pend, v_owner);
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.guesses WHERE sticker_id = v_pend AND user_id = v_owner AND hidden)
              OR NOT EXISTS (SELECT 1 FROM public.guesses WHERE sticker_id = v_pend AND confirmed_at IS NOT NULL) THEN fails := fails || ' 14'; END IF;
  -- admin_guesses shows hidden ones too
  n := n + 1; IF (SELECT count(*) FROM public.admin_guesses(v_pend)) <> 2 THEN fails := fails || ' 15'; END IF;
  -- unknown guess
  n := n + 1; ok := false; BEGIN PERFORM public.hide_guess(v_pend, gen_random_uuid()); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 16'; END IF;

  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n;
  ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $$;
