-- 043: adding stickers opens to every signed-in member (Victor 13.12.2026). Members' stickers wait in the review
-- queue (status pending), like the owner's; editing a sticker stays with the owner only (stickers UPDATE policy:
-- can_edit_me, which only the owner has; authors can only withdraw a pending sticker).
-- 1) submit_sticker: the 027 "submissions are not open yet" line is removed; the member checks (own pending folder,
--    file exists, location text, 20 a day, duplicate photo) were already there.
-- 2) can_write_pending_folder: a member may write (and delete) files in their own pending/<uid>/ folder; the owner
--    still also writes virtual authors' folders. Bucket: private, JPEG only, 15 MB.
-- Rollback: 043_rollback.sql.
BEGIN;

CREATE OR REPLACE FUNCTION public.submit_sticker(p_club_id bigint, p_image_url text, p_difficulty smallint, p_location text DEFAULT NULL::text, p_latitude double precision DEFAULT NULL::double precision, p_longitude double precision DEFAULT NULL::double precision, p_found date DEFAULT NULL::date, p_photo_hash text DEFAULT NULL::text, p_act_as uuid DEFAULT NULL::uuid, p_new_club_name text DEFAULT NULL::text, p_new_club_country text DEFAULT NULL::text)
 RETURNS stickers
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_actor uuid := public.current_actor(p_act_as);
        v_owner boolean := EXISTS (SELECT 1 FROM public.owners WHERE user_id = (SELECT auth.uid()));
        v_pending text := 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/stickers-pending/';
        v_review boolean;  -- 030: an owner's upload into stickers-pending goes to the review queue like a member's
        v_row public.stickers;
        v_dup bigint;
        v_new_name text := nullif(btrim(regexp_replace(p_new_club_name, '\s+', ' ', 'g')), '');  -- 037
BEGIN
  v_review := v_owner AND left(coalesce(p_image_url, ''), length(v_pending)) = v_pending;
  IF v_review THEN
    -- 030: the owner (or a virtual author via Act as): an existing file in the actor's own pending folder
    IF substr(p_image_url, length(v_pending) + 1) !~ ('^pending/' || v_actor::text || '/[A-Za-z0-9_.-]+$')
       OR p_image_url LIKE '%..%' THEN
      RAISE EXCEPTION 'image must be in your pending folder' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects
                    WHERE bucket_id = 'stickers-pending' AND name = substr(p_image_url, length(v_pending) + 1)) THEN
      RAISE EXCEPTION 'image not uploaded' USING ERRCODE = 'P0002';
    END IF;
  ELSIF v_owner THEN
    IF p_image_url IS NULL
       OR p_image_url !~ '^https://rbmeslzlbsolkxnvesqb\.supabase\.co/storage/v1/object/public/stickers/[^?#]+$'
       OR p_image_url LIKE '%..%' THEN
      RAISE EXCEPTION 'image must be in the stickers bucket' USING ERRCODE = '22023';
    END IF;
  ELSE
    -- 043: member submissions open (Victor 13.12.2026); the 027 closing line is gone, the checks below stay.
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
  -- 037: either a club from the list or a proposed new club (name + optional country) that waits for review
  IF p_club_id IS NOT NULL THEN
    IF v_new_name IS NOT NULL OR p_new_club_country IS NOT NULL THEN
      RAISE EXCEPTION 'give a club or a new club, not both' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id) THEN
      RAISE EXCEPTION 'club not found' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    -- 040: neither a club nor a new club = "I don't know the club"; it waits in the queue until the owner picks one
    IF v_owner AND NOT v_review THEN  -- approved at once: it must have a real club
      RAISE EXCEPTION 'a new club needs review: upload through /add.html' USING ERRCODE = '22023';
    END IF;
    IF v_new_name IS NULL AND p_new_club_country IS NOT NULL THEN
      RAISE EXCEPTION 'choose the club' USING ERRCODE = '22023';
    END IF;
    IF v_new_name IS NOT NULL AND (char_length(v_new_name) NOT BETWEEN 2 AND 80 OR v_new_name ~ '[<>"[:cntrl:]]') THEN
      RAISE EXCEPTION 'bad club name' USING ERRCODE = '22023';
    END IF;
    IF p_new_club_country IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.countries WHERE code = p_new_club_country) THEN
      RAISE EXCEPTION 'country not found' USING ERRCODE = 'P0002';
    END IF;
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
                               found, photo_hash, author_id, status, approved_at,
                               proposed_club_name, proposed_club_country)
  VALUES (p_club_id, p_image_url, p_difficulty, nullif(btrim(p_location), ''), p_latitude,
          p_longitude, p_found, p_photo_hash, v_actor,
          CASE WHEN v_owner AND NOT v_review THEN 'approved' ELSE 'pending' END,
          CASE WHEN v_owner AND NOT v_review THEN now() END,
          CASE WHEN p_club_id IS NULL THEN v_new_name END, CASE WHEN p_club_id IS NULL THEN p_new_club_country END)
  ON CONFLICT (image_url) DO NOTHING
  RETURNING * INTO v_row;
  IF v_row.id IS NULL THEN  -- a parallel call with the same image_url won
    SELECT * INTO v_row FROM public.stickers WHERE image_url = p_image_url;
    IF v_row.author_id IS DISTINCT FROM v_actor THEN
      RAISE EXCEPTION 'image already used' USING ERRCODE = '23505';
    END IF;
  END IF;
  RETURN v_row;
END $function$;

CREATE OR REPLACE FUNCTION public.can_write_pending_folder(p_folder text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT (SELECT auth.uid()) IS NOT NULL
     AND (p_folder = (SELECT auth.uid())::text
          OR (public.is_owner() AND EXISTS (SELECT 1 FROM public.virtual_authors va WHERE va.user_id::text = p_folder)));
$function$;

-- premortem 043 (1): the 030 owner policies now also match members' own folders; permissive policies OR together,
-- so without this a member could delete (and re-upload) the file of a sticker already in review and swap the
-- picture the owner approves. Members: only files no pending sticker uses. The owner keeps full control.
-- premortem 043 (2): a member's folder holds at most 30 files (uploads with no submit are not counted by the
-- 20-a-day limit). SECURITY DEFINER so the count is not filtered by storage RLS.
CREATE OR REPLACE FUNCTION public.pending_folder_has_room(p_folder text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT (SELECT count(*) FROM storage.objects o
           WHERE o.bucket_id = 'stickers-pending' AND o.name LIKE 'pending/' || p_folder || '/%') < 30;
$function$;
REVOKE ALL ON FUNCTION public.pending_folder_has_room(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.pending_folder_has_room(text) TO authenticated;

DROP POLICY IF EXISTS "Owners delete pending files" ON storage.objects;
CREATE POLICY "Owners delete pending files" ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id = 'stickers-pending'
    AND name ~ '^pending/[0-9a-f-]{36}/[A-Za-z0-9_.-]+$'
    AND public.can_write_pending_folder(split_part(name, '/', 2))
    AND (public.is_owner() OR NOT public.pending_file_locked(name))
  );
DROP POLICY IF EXISTS "Owners write pending files" ON storage.objects;
CREATE POLICY "Owners write pending files" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'stickers-pending'
    AND name ~ '^pending/[0-9a-f-]{36}/[A-Za-z0-9_.-]+$'
    AND public.can_write_pending_folder(split_part(name, '/', 2))
    AND (public.is_owner() OR (NOT public.pending_file_locked(name) AND public.pending_folder_has_room(split_part(name, '/', 2))))
  );

COMMIT;
