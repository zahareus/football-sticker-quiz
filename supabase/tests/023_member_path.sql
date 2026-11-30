-- 023 member-path check. ONE DO block that always ends in an exception: every row and file entry it
-- creates is rolled back, nothing reaches reconcile/generation. Success = error text starting 'ALL_OK'.
-- Run via Management API (postgres) AFTER 023 is applied (or in the same transaction for a dry run).
-- auth.uid() is faked with request.jwt.claims.
DO $$
DECLARE
  v_owner  uuid := (SELECT user_id FROM public.owners LIMIT 1);
  v_member uuid := (SELECT p.id FROM public.profiles p
                     WHERE NOT EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = p.id)
                       AND NOT EXISTS (SELECT 1 FROM public.virtual_authors v WHERE v.user_id = p.id) LIMIT 1);
  v_other  uuid := (SELECT p.id FROM public.profiles p
                     WHERE p.id <> v_member AND NOT EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = p.id) LIMIT 1);
  v_club   bigint := (SELECT id FROM public.clubs ORDER BY id LIMIT 1);
  v_p      text := 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/';
  r public.stickers; m record;
  n int := 0; fails text := ''; ok boolean; v_path text;
BEGIN
  -- files "uploaded" by the member and by someone else (rows only; rolled back)
  INSERT INTO storage.objects (bucket_id, name, owner_id) VALUES
    ('stickers-pending', 'pending/' || v_member || '/t023_a.jpg', v_member::text),
    ('stickers-pending', 'pending/' || v_other  || '/t023_x.jpg', v_other::text);
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);

  -- 1 member submission → pending, approved_at NULL, author = member
  r := public.submit_sticker(v_club, v_p || 'pending/' || v_member || '/t023_a.jpg', 1::smallint, 'Delft', NULL, NULL, '2026-11-01', repeat('cd', 32));
  n := n + 1; IF NOT (r.status = 'pending' AND r.approved_at IS NULL AND r.author_id = v_member) THEN fails := fails || ' 1'; END IF;
  -- (2 "anon does not see it" is a live REST check after apply: SET ROLE does not work via Management API)
  -- 2 its file is frozen while it waits (no delete / re-upload under that name)
  n := n + 1; IF NOT public.pending_file_locked('pending/' || v_member || '/t023_a.jpg') THEN fails := fails || ' 2'; END IF;
  -- 2b a location that could break out of an inline <script> → refused
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_p || 'pending/' || v_member || '/t023_a.jpg', 1::smallint, 'x</script><script>alert(1)');
  EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 2b'; END IF;
  -- 3 my_sticker: the author sees it
  n := n + 1; SELECT * INTO m FROM public.my_sticker(r.id);
  IF m.status IS DISTINCT FROM 'pending' THEN fails := fails || ' 3'; END IF;
  -- 4 someone else's file → refused
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_p || 'pending/' || v_other || '/t023_x.jpg', 1::smallint);
  EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 4'; END IF;
  -- 5 a file that was never uploaded → refused
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_p || 'pending/' || v_member || '/nope.jpg', 1::smallint);
  EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 5'; END IF;
  -- 6 a member pointing at the public bucket → refused
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/club_1/x.jpg', 1::smallint);
  EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 6'; END IF;
  -- 7 path tricks → refused
  n := n + 1; ok := false;
  BEGIN PERFORM public.submit_sticker(v_club, v_p || 'pending/' || v_member || '/../' || v_other || '/t023_x.jpg', 1::smallint);
  EXCEPTION WHEN invalid_parameter_value THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 7'; END IF;
  -- 8 another member cannot read it nor withdraw it
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
  n := n + 1; IF EXISTS (SELECT 1 FROM public.my_sticker(r.id)) THEN fails := fails || ' 8a'; END IF;
  ok := false;
  BEGIN PERFORM public.withdraw_sticker(r.id); EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 8b'; END IF;
  -- 9 the owner sees it (queue)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  n := n + 1; IF NOT EXISTS (SELECT 1 FROM public.my_sticker(r.id)) THEN fails := fails || ' 9'; END IF;
  -- 10 owner path unchanged: public bucket → approved
  n := n + 1;
  IF (public.submit_sticker(v_club, 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/t023/o.jpg', 1::smallint)).status <> 'approved'
  THEN fails := fails || ' 10'; END IF;
  -- 11 the author withdraws: row gone, path returned
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_member, 'role', 'authenticated')::text, true);
  n := n + 1; v_path := public.withdraw_sticker(r.id);
  IF v_path <> 'pending/' || v_member || '/t023_a.jpg' OR EXISTS (SELECT 1 FROM public.stickers WHERE id = r.id)
  THEN fails := fails || ' 11'; END IF;
  n := n + 1; IF public.pending_file_locked(v_path) THEN fails := fails || ' 11b'; END IF; -- withdrawn: the file is free to delete
  -- 12 an approved sticker cannot be withdrawn
  n := n + 1; ok := false;
  BEGIN PERFORM public.withdraw_sticker((SELECT id FROM public.stickers WHERE status = 'approved' LIMIT 1));
  EXCEPTION WHEN no_data_found THEN ok := true; END;
  IF NOT ok THEN fails := fails || ' 12'; END IF;

  IF fails = '' THEN RAISE EXCEPTION 'ALL_OK %/%', n, n;
  ELSE RAISE EXCEPTION 'FAILED:% (of %)', fails, n; END IF;
END $$;
