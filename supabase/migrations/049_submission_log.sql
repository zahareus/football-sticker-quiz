-- 049: withdrawing a sticker no longer gives back a place in the 20-a-day limit.
-- submit_sticker counted rows in stickers, and withdraw_sticker (023) deletes the row. So a member could loop submit
-- and withdraw on one photo for ever, and each pass rang the owner's bell and sent a Telegram message (045).
-- Now each member submission leaves a line in sticker_submissions, which withdraw does not touch, and the limit
-- counts those lines.
-- The change for members: a sticker added and withdrawn still counts as one of the 20 that day.
-- The owner and virtual authors (Act as) have no limit, as before, and leave no lines here.
-- Rollback: 049_rollback.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.sticker_submissions (
  sticker_id bigint PRIMARY KEY,  -- no foreign key on purpose: the line must outlive a withdrawn sticker
  author_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sticker_submissions_author_idx ON public.sticker_submissions (author_id, created_at);

ALTER TABLE public.sticker_submissions ENABLE ROW LEVEL SECURITY;  -- no policies: only submit_sticker reads and writes it
REVOKE ALL ON public.sticker_submissions FROM PUBLIC, anon, authenticated;

-- the last day's member stickers, so nobody gets a fresh 20 when this is applied
INSERT INTO public.sticker_submissions (sticker_id, author_id, created_at)
SELECT s.id, s.author_id, s.created_at
  FROM public.stickers s
 WHERE s.author_id IS NOT NULL AND s.created_at > now() - interval '1 day'
   AND NOT EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = s.author_id)
   AND NOT EXISTS (SELECT 1 FROM public.virtual_authors va WHERE va.user_id = s.author_id);

-- the 043 function; new: what the limit counts, the line in sticker_submissions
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
  -- 049: counts submissions, not rows in stickers, so withdraw does not free a slot
  -- ponytail: count-then-insert is not serialized; parallel calls can pass 20 by a few
  IF NOT v_owner AND (SELECT count(*) FROM public.sticker_submissions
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
  ELSIF NOT v_owner THEN
    INSERT INTO public.sticker_submissions (sticker_id, author_id) VALUES (v_row.id, v_actor);  -- 049
  END IF;
  RETURN v_row;
END $function$;

-- same signature: CREATE OR REPLACE keeps the 037 grants (authenticated, service_role; not anon)

-- Self-check
DO $$ BEGIN
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.sticker_submissions'::regclass)
     OR has_table_privilege('anon', 'public.sticker_submissions', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
     OR has_table_privilege('authenticated', 'public.sticker_submissions', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE') THEN
    RAISE EXCEPTION '049 self-check: sticker_submissions is open to clients'; END IF;
  IF has_function_privilege('anon','public.submit_sticker(bigint,text,smallint,text,double precision,double precision,date,text,uuid,text,text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.submit_sticker(bigint,text,smallint,text,double precision,double precision,date,text,uuid,text,text)','EXECUTE') THEN
    RAISE EXCEPTION '049 self-check: submit_sticker grants'; END IF;
END $$;

COMMIT;
