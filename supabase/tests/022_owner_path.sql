-- 022 check: change_sticker_club. One DO block that always ends in an exception, so the
-- club change and the temporary report are rolled back. Success = 'ALL_OK n/n'.
-- Run via Management API (postgres); auth.uid() is faked with request.jwt.claims.
DO $$
DECLARE
  v_owner uuid := (SELECT user_id FROM public.owners LIMIT 1);
  v_other uuid := (SELECT id FROM public.profiles WHERE id <> (SELECT user_id FROM public.owners LIMIT 1) ORDER BY id LIMIT 1);
  v_st bigint := (SELECT id FROM public.stickers WHERE status = 'approved' ORDER BY id LIMIT 1);
  v_old bigint; v_new bigint; v_rep bigint; v_ret bigint;
  n int := 0; fails text := ''; ok boolean;
BEGIN
  SELECT club_id INTO v_old FROM public.stickers WHERE id = v_st;
  v_new := (SELECT id FROM public.clubs WHERE id <> v_old ORDER BY id LIMIT 1);
  INSERT INTO public.reports (sticker_id, user_id, reason, suggested_club_id)
  VALUES (v_st, v_other, 'wrong_club', v_new) RETURNING id INTO v_rep;

  -- member refused
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  n := n + 1; ok := false; BEGIN PERFORM public.change_sticker_club(v_st, v_new); EXCEPTION WHEN insufficient_privilege THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 1'; END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  -- unknown club / same club / wrong report
  n := n + 1; ok := false; BEGIN PERFORM public.change_sticker_club(v_st, -1); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 2'; END IF;
  n := n + 1; ok := false; BEGIN PERFORM public.change_sticker_club(v_st, v_old); EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 3'; END IF;
  n := n + 1; ok := false; BEGIN PERFORM public.change_sticker_club(v_st, v_new, -1); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 4'; END IF;
  n := n + 1; IF (SELECT club_id FROM public.stickers WHERE id = v_st) <> v_old THEN fails := fails || ' 5'; END IF;  -- failed calls changed nothing
  -- real change with the report
  v_ret := public.change_sticker_club(v_st, v_new, v_rep);
  n := n + 1; IF v_ret <> v_old THEN fails := fails || ' 6'; END IF;
  n := n + 1; IF (SELECT club_id FROM public.stickers WHERE id = v_st) <> v_new THEN fails := fails || ' 7'; END IF;
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.reports WHERE id = v_rep AND status = 'resolved' AND resolved_by = v_owner) THEN fails := fails || ' 8'; END IF;
  -- the report is closed now: using it again fails
  n := n + 1; ok := false; BEGIN PERFORM public.change_sticker_club(v_st, v_old, v_rep); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 9'; END IF;

  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n;
  ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $$;
