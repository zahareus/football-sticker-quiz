-- 027: close member submissions for the 3.0 launch (Victor 30.11): everyone can sign in; only owners add stickers
-- (directly or as a virtual author via Act as). Reopen = 027_rollback.sql (back to 023's open submit_sticker + upload policy).
-- my_sticker / withdraw_sticker / read+delete policies stay, so /s.html and /me.html keep working.
BEGIN;
SET LOCAL lock_timeout = '2s';
DROP POLICY "Members write own pending files" ON storage.objects;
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
    -- 027: member submissions closed for the 3.0 launch (Victor 30.11); owners and virtual authors (Act as) still add.
    RAISE EXCEPTION 'submissions are not open yet' USING ERRCODE = '42501';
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
-- self-check: a member gets 42501 before any other check; grants unchanged (authenticated only)
DO $$ BEGIN
  IF position('submissions are not open yet' in pg_get_functiondef('public.submit_sticker(bigint,text,smallint,text,double precision,double precision,date,text,uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '027 self-check: guard missing'; END IF;
  IF has_function_privilege('anon','public.submit_sticker(bigint,text,smallint,text,double precision,double precision,date,text,uuid)','EXECUTE') THEN
    RAISE EXCEPTION '027 self-check: anon can execute'; END IF;
  IF EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='storage' AND tablename='objects' AND policyname='Members write own pending files') THEN
    RAISE EXCEPTION '027 self-check: member upload policy still there'; END IF;
END $$;
COMMIT;
