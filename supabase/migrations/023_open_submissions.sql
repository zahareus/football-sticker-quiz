-- 023: open submissions to members — their stickers wait for review (012 step B, the part pages need).
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: SPEC.md §3 (012 B, 020), §5 "Add". Victor 30.11: owner and "act as" uploads stay approved at once;
-- everyone else goes to the queue. Approve = Edge Function approve-sticker (already live), reject = 018.
--
-- What it does:
--   * submit_sticker: a member's photo must sit in the private bucket under pending/<their id>/ and exist
--     there; the row is 'pending' with approved_at NULL; at most 20 a day. The owner path is unchanged.
--   * storage.objects policies for stickers-pending: a member writes, reads (signed URL on /s.html) and
--     deletes only inside pending/<own id>/; the owner reads all of them (review queue). No UPDATE.
--   * my_sticker(id): the author (or the owner) reads one own row whatever its status — RLS shows anon
--     only approved, and that stays.
--   * withdraw_sticker(id): the author deletes an own PENDING row; returns the storage path so the page
--     removes the file (its DELETE policy allows only the own folder).
-- Premortem 30.11 (built in): a file under a pending row cannot be deleted or re-uploaded (swap after
-- review → approve publishes other bytes); member location ≤120 chars, no < > " or control chars (the old
-- generator puts it into an inline <script>); the daily limit is checked after "same image_url → same row";
-- the policies come first and lock_timeout is 2 s (CREATE POLICY locks storage.objects).
-- Rollback: supabase/migrations/023_rollback.sql (dry-run it in BEGIN … ROLLBACK before applying).
-- NOT here (on purpose, see project memory 3.0 launch):
--   * DEFAULT 'pending' / approved_at NULL / REVOKE direct INSERT — on launch day: the n8n form
--     (dGmModNhxarQFxjf) and the old upload pages still insert directly.
--   * club_id NULL ("I don't know the club") — after v3 is merged: the old site breaks on NULL clubs.
--   * new club from the add form; cleanup of rejected files after 30 days (pg_cron).
-- Readers with the service key that would see pending rows: optimize-images.js now filters approved
-- (same commit); optimize-image Edge Function cannot parse a non-public URL and stops (400).

BEGIN;
SET LOCAL lock_timeout = '2s';

-- ── storage first (CREATE POLICY takes a lock on storage.objects: fail fast, before anything else) ──
-- A file that a pending row points at is frozen: no delete, no re-upload under its name, until the row is
-- approved (file moves), rejected or withdrawn (row gone first). SECURITY DEFINER: RLS hides pending rows.
CREATE FUNCTION public.pending_file_locked(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT EXISTS (SELECT 1 FROM public.stickers
                  WHERE image_url = 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/' || p_name
                    AND status = 'pending');
$$;
REVOKE ALL ON FUNCTION public.pending_file_locked(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pending_file_locked(text) TO authenticated;

CREATE POLICY "Members write own pending files" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'stickers-pending'
              AND (storage.foldername(name))[1] = 'pending'
              AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
              AND NOT public.pending_file_locked(name));
CREATE POLICY "Members read own pending files" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'stickers-pending'
         AND ((storage.foldername(name))[2] = (SELECT auth.uid())::text OR (SELECT public.is_owner())));
CREATE POLICY "Members delete own pending files" ON storage.objects FOR DELETE TO authenticated
  USING (bucket_id = 'stickers-pending'
         AND (storage.foldername(name))[1] = 'pending'
         AND (storage.foldername(name))[2] = (SELECT auth.uid())::text
         AND NOT public.pending_file_locked(name));

-- ── submit_sticker: same signature, member path added ───────────────────────────────
CREATE OR REPLACE FUNCTION public.submit_sticker(
  p_club_id bigint, p_image_url text, p_difficulty smallint,
  p_location text DEFAULT NULL, p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL, p_found date DEFAULT NULL,
  p_photo_hash text DEFAULT NULL, p_act_as uuid DEFAULT NULL)
RETURNS public.stickers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as);
        v_owner boolean := EXISTS (SELECT 1 FROM public.owners WHERE user_id = (SELECT auth.uid()));
        v_pending text := 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/';
        v_row public.stickers;
        v_dup bigint;
BEGIN
  IF v_owner THEN
    IF p_image_url IS NULL
       OR p_image_url !~ '^https://rbmeslzlbsolkxnvesqb\.supabase\.co/storage/v1/object/public/stickers/[^?#]+$'
       OR p_image_url LIKE '%..%' THEN
      RAISE EXCEPTION 'image must be in the stickers bucket' USING ERRCODE = '22023';
    END IF;
  ELSE
    -- a member: only an existing file in their own pending folder, plain file name
    IF p_image_url IS NULL
       OR left(p_image_url, length(v_pending)) <> v_pending
       OR substr(p_image_url, length(v_pending) + 1) !~ ('^pending/' || v_actor::text || '/[A-Za-z0-9_.-]+$')
       OR p_image_url LIKE '%..%' THEN
      RAISE EXCEPTION 'image must be in your pending folder' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects
                    WHERE bucket_id = 'stickers-pending' AND name = substr(p_image_url, length(v_pending) + 1)) THEN
      RAISE EXCEPTION 'image not uploaded' USING ERRCODE = 'P0002';
    END IF;
    -- free text from a member: the old generator writes location into an inline <script>
    IF char_length(p_location) > 120 OR p_location ~ '[<>"[:cntrl:]]' THEN
      RAISE EXCEPTION 'bad location' USING ERRCODE = '22023';
    END IF;
  END IF;
  IF p_difficulty IS NULL OR p_difficulty NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'difficulty must be 1-3' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id) THEN
    RAISE EXCEPTION 'club not found' USING ERRCODE = 'P0002';
  END IF;
  IF (p_latitude IS NULL) <> (p_longitude IS NULL)
     OR p_latitude NOT BETWEEN -90 AND 90 OR p_longitude NOT BETWEEN -180 AND 180 THEN
    RAISE EXCEPTION 'bad coordinates' USING ERRCODE = '22023';
  END IF;
  IF p_photo_hash IS NOT NULL AND p_photo_hash !~ '^[0-9a-f]{64}$' THEN
    RAISE EXCEPTION 'photo_hash must be sha256 hex' USING ERRCODE = '22023';
  END IF;

  -- retry after a lost reply: same image_url -> the same sticker
  SELECT * INTO v_row FROM public.stickers WHERE image_url = p_image_url;
  IF FOUND THEN
    IF v_row.author_id IS DISTINCT FROM v_actor THEN  -- never hand back someone else's row
      RAISE EXCEPTION 'image already used' USING ERRCODE = '23505';
    END IF;
    RETURN v_row;
  END IF;

  -- after the retry check, so a retried 20th call still gets its row
  -- ponytail: count-then-insert is not serialized, and withdraw frees a slot; parallel calls can pass 20 by a few
  IF NOT v_owner AND (SELECT count(*) FROM public.stickers
                       WHERE author_id = v_actor AND created_at > now() - interval '1 day') >= 20 THEN
    RAISE EXCEPTION 'too many stickers today' USING ERRCODE = '54000';
  END IF;

  IF p_photo_hash IS NOT NULL THEN
    SELECT id INTO v_dup FROM public.stickers
     WHERE photo_hash = p_photo_hash AND status <> 'rejected' LIMIT 1;
    IF v_dup IS NOT NULL THEN
      RAISE EXCEPTION 'duplicate photo' USING ERRCODE = '23505', DETAIL = 'sticker ' || v_dup;
    END IF;
  END IF;

  INSERT INTO public.stickers (club_id, image_url, difficulty, location, latitude, longitude,
                               found, photo_hash, author_id, status, approved_at)
  VALUES (p_club_id, p_image_url, p_difficulty, nullif(btrim(p_location), ''), p_latitude,
          p_longitude, p_found, p_photo_hash, v_actor,
          CASE WHEN v_owner THEN 'approved' ELSE 'pending' END,
          CASE WHEN v_owner THEN now() END)
  ON CONFLICT (image_url) DO NOTHING
  RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN  -- a parallel call with the same image_url won
    SELECT * INTO v_row FROM public.stickers WHERE image_url = p_image_url;
    IF v_row.author_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'image already used' USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN v_row;
END $$;
-- CREATE OR REPLACE keeps 020's grants (authenticated only); re-asserted by the self-check below.

-- ── one own sticker, any status ───────────────────────────────────────────────────────
CREATE FUNCTION public.my_sticker(p_id bigint, p_act_as uuid DEFAULT NULL)
RETURNS TABLE (id bigint, club_id bigint, club_name text, image_url text, status text, reject_reason text,
               location text, found date, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.id, s.club_id, c.name, s.image_url, s.status, s.reject_reason, s.location, s.found, s.created_at
    FROM public.stickers s LEFT JOIN public.clubs c ON c.id = s.club_id
   WHERE s.id = p_id
     AND (s.author_id = public.current_actor(p_act_as) OR public.is_owner());
$$;
REVOKE ALL ON FUNCTION public.my_sticker(bigint, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_sticker(bigint, uuid) TO authenticated;

-- ── withdraw an own sticker while it waits ────────────────────────────────────────────
CREATE FUNCTION public.withdraw_sticker(p_id bigint, p_act_as uuid DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as); v_url text;
BEGIN
  DELETE FROM public.stickers
   WHERE id = p_id AND author_id = v_actor AND status = 'pending'
  RETURNING image_url INTO v_url;
  IF v_url IS NULL THEN
    RAISE EXCEPTION 'nothing to withdraw' USING ERRCODE = 'P0002';
  END IF;
  RETURN substr(v_url, length('https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/') + 1);
END $$;
REVOKE ALL ON FUNCTION public.withdraw_sticker(bigint, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.withdraw_sticker(bigint, uuid) TO authenticated;

-- Self-check
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.submit_sticker(bigint, text, smallint, text, double precision, double precision, date, text, uuid)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.submit_sticker(bigint, text, smallint, text, double precision, double precision, date, text, uuid)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.my_sticker(bigint, uuid)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.withdraw_sticker(bigint, uuid)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.pending_file_locked(text)', 'EXECUTE')
  OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
        AND policyname LIKE 'Members % own pending files') <> 3
  OR (SELECT column_default FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'stickers' AND column_name = 'status') <> '''approved''::text'
  THEN RAISE EXCEPTION '023: state not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback: 023_rollback.sql
