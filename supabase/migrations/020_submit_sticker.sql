-- 020: submit_sticker RPC (owner path) + unique image_url / photo_hash
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Numbering: 018 (admin RPCs) and 019 (old RPCs) stay reserved for SPEC.md §3; this one is
-- the first step of the "add and moderate" package (Victor, 2026-11-30).
--
-- What it does now (changes no behaviour — nothing calls it yet):
--   * submit_sticker(): the single way stickers will be added. Today ONLY owners may call it
--     (Victor, or Victor acting as a virtual author); their stickers are approved at once
--     (decision 2026-11-30: owner and "act as" uploads skip the queue). Anyone else gets
--     'submissions are not open yet' until the moderation path exists (018 approve Edge
--     Function, pending-bucket policies, n8n poster status guard).
--   * unique image_url: a retried call after a lost reply returns the same sticker instead
--     of a duplicate row (upload-batch.js already re-reads by image_url on retry).
--   * unique photo_hash among non-rejected stickers (sha256 of the ORIGINAL file, 64 hex);
--     existing rows have none. A repeat photo fails with 23505 and names the existing id.
--   * bucket stickers-pending is NOT created here: storage.buckets has protect_bucket_control_*
--     triggers (direct SQL insert/delete is guarded) and nothing uses the bucket yet. It is
--     created via the Storage API, with its policies, in the step that opens submissions.
--   * Notes for 018 approve: un-rejecting a sticker can hit 23505 on photo_hash if the same
--     photo was submitted again meanwhile; clients handle 23505 by code, not by text
--     (it comes both from submit_sticker's RAISE and from the index in a race).
-- Not here: switching upload.js / upload-batch.js to this RPC (next commit), default
-- 'pending' + revoking direct INSERT (last step of the package), club_id NULL (v3 only).

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE UNIQUE INDEX stickers_image_url_key ON public.stickers (image_url);
CREATE UNIQUE INDEX stickers_photo_hash_key ON public.stickers (photo_hash)
  WHERE photo_hash IS NOT NULL AND status <> 'rejected';

CREATE FUNCTION public.submit_sticker(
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
        v_row public.stickers;
        v_dup bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.owners WHERE user_id = (SELECT auth.uid())) THEN
    RAISE EXCEPTION 'submissions are not open yet' USING ERRCODE = '42501';
  END IF;
  IF p_image_url IS NULL
     OR p_image_url !~ '^https://rbmeslzlbsolkxnvesqb\.supabase\.co/storage/v1/object/public/stickers/[^?#]+$'
     OR p_image_url LIKE '%..%' THEN
    RAISE EXCEPTION 'image must be in the stickers bucket' USING ERRCODE = '22023';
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
          p_longitude, p_found, p_photo_hash, v_actor, 'approved', now())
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
REVOKE ALL ON FUNCTION public.submit_sticker(bigint, text, smallint, text, double precision,
  double precision, date, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_sticker(bigint, text, smallint, text, double precision,
  double precision, date, text, uuid) TO authenticated;

-- Self-check
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.submit_sticker(bigint, text, smallint, text, double precision, double precision, date, text, uuid)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.submit_sticker(bigint, text, smallint, text, double precision, double precision, date, text, uuid)', 'EXECUTE')
  OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'stickers_image_url_key')
  OR NOT EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'stickers_photo_hash_key')
  THEN RAISE EXCEPTION '020: state not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback (nothing calls it until upload.js is switched; after that, revert the client first):
-- BEGIN;
-- DROP FUNCTION public.submit_sticker(bigint, text, smallint, text, double precision,
--   double precision, date, text, uuid);
-- DROP INDEX public.stickers_photo_hash_key;
-- DROP INDEX public.stickers_image_url_key;
-- COMMIT;
