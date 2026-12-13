-- 037: a new club goes through review together with its sticker (Victor 13.12, Todoist 6j8JC554CJV9CCHp).
-- The proposal lives ON THE STICKER (proposed_club_name/_country, club_id NULL), never in public.clubs: an INSERT
-- into clubs fires 004 (page regeneration) and the club list/search index are public. The club row is created only
-- when the owner approves (approve-sticker → set_pending_sticker_club, service role), under an advisory lock so two
-- approvals of one new club make one club.
-- Also: search_clubs (accent- and typo-tolerant, pg_trgm + unaccent), and the two old direct INSERT policies
-- (clubs, stickers; can_upload) narrowed to the owner — members write only through submit_sticker (premortem 037).
-- 🔴 stickers_club_or_proposal forbids an APPROVED sticker without a club: this closes "Help identify" for unknown
-- clubs (015, build.js buildIdentify) until its own migration relaxes the check.
-- Rollback: 037_rollback.sql (refuses while stickers without a club exist).
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE EXTENSION IF NOT EXISTS pg_trgm WITH SCHEMA extensions;
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA extensions;

-- "🇵🇹 Sporting CP" → "sporting cp", "TSV Schmölz" (NFD in the DB too) → "tsv schmolz"
CREATE FUNCTION public.club_key(p text)
RETURNS text
LANGUAGE sql
IMMUTABLE PARALLEL SAFE
SET search_path = ''
AS $$
  SELECT btrim(regexp_replace(
    lower(extensions.unaccent('extensions.unaccent'::regdictionary, normalize(coalesce(p, ''), NFC))),
    '[^[:alnum:]]+', ' ', 'g'))
$$;

-- ponytail: no index, ~820 clubs scanned per call; add a trigram index on club_key(name) past ~20k clubs
CREATE FUNCTION public.search_clubs(q text)
RETURNS TABLE (id bigint, name text, country text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH k AS (SELECT public.club_key(left(q, 80)) AS k),
       c AS (SELECT cl.id, cl.name, cl.country, public.club_key(cl.name) AS ck FROM public.clubs cl)
  SELECT c.id, c.name, c.country
    FROM c, k
   WHERE k.k <> ''
     AND (c.ck LIKE '%' || k.k || '%' OR extensions.word_similarity(k.k, c.ck) >= 0.4)
   ORDER BY (c.ck LIKE k.k || '%') DESC,
            ((' ' || c.ck) LIKE ('% ' || k.k || '%')) DESC,
            extensions.word_similarity(k.k, c.ck) DESC,
            c.name
   LIMIT 10
$$;
REVOKE ALL ON FUNCTION public.search_clubs(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.search_clubs(text) TO anon, authenticated, service_role;

ALTER TABLE public.stickers
  ADD COLUMN proposed_club_name text,
  ADD COLUMN proposed_club_country text REFERENCES public.countries(code),
  ADD CONSTRAINT stickers_proposed_club_name_check CHECK (proposed_club_name IS NULL OR (
    char_length(proposed_club_name) BETWEEN 2 AND 80 AND proposed_club_name !~ '[<>"[:cntrl:]]'
    AND proposed_club_name = btrim(proposed_club_name))),
  ADD CONSTRAINT stickers_club_or_proposal CHECK (
    club_id IS NOT NULL OR (status <> 'approved' AND proposed_club_name IS NOT NULL));
ALTER TABLE public.stickers ALTER COLUMN club_id DROP NOT NULL;

DROP FUNCTION public.submit_sticker(bigint, text, smallint, text, double precision, double precision, date, text, uuid);
CREATE FUNCTION public.submit_sticker(
  p_club_id bigint, p_image_url text, p_difficulty smallint,
  p_location text DEFAULT NULL, p_latitude double precision DEFAULT NULL,
  p_longitude double precision DEFAULT NULL, p_found date DEFAULT NULL,
  p_photo_hash text DEFAULT NULL, p_act_as uuid DEFAULT NULL,
  p_new_club_name text DEFAULT NULL, p_new_club_country text DEFAULT NULL)
RETURNS public.stickers
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
  -- 037: either a club from the list or a proposed new club (name + optional country) that waits for review
  IF p_club_id IS NOT NULL THEN
    IF v_new_name IS NOT NULL OR p_new_club_country IS NOT NULL THEN
      RAISE EXCEPTION 'give a club or a new club, not both' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id) THEN
      RAISE EXCEPTION 'club not found' USING ERRCODE = 'P0002';
    END IF;
  ELSE
    IF v_new_name IS NULL THEN
      RAISE EXCEPTION 'choose the club' USING ERRCODE = '22023';
    END IF;
    IF v_owner AND NOT v_review THEN  -- approved at once: it must have a real club
      RAISE EXCEPTION 'a new club needs review: upload through /add.html' USING ERRCODE = '22023';
    END IF;
    IF char_length(v_new_name) NOT BETWEEN 2 AND 80 OR v_new_name ~ '[<>"[:cntrl:]]' THEN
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
END $$;
REVOKE ALL ON FUNCTION public.submit_sticker(bigint, text, smallint, text, double precision, double precision, date, text, uuid, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.submit_sticker(bigint, text, smallint, text, double precision, double precision, date, text, uuid, text, text) TO authenticated, service_role;

-- Approval side (approve-sticker Edge Function, service role): give a pending sticker its club — an existing one,
-- or a new one created here. Same name (club_key) + country → the existing club, never a second one.
CREATE FUNCTION public.set_pending_sticker_club(
  p_sticker_id bigint, p_club_id bigint DEFAULT NULL,
  p_new_name text DEFAULT NULL, p_new_country text DEFAULT NULL)
RETURNS TABLE (out_club_id bigint, out_created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_name text := nullif(btrim(regexp_replace(p_new_name, '\s+', ' ', 'g')), '');
        v_club bigint; v_created boolean := false; v_flag text;
BEGIN
  IF (p_club_id IS NULL) = (v_name IS NULL) THEN
    RAISE EXCEPTION 'give a club or a new club' USING ERRCODE = '22023';
  END IF;
  PERFORM 1 FROM public.stickers s WHERE s.id = p_sticker_id AND s.status = 'pending' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sticker is not pending' USING ERRCODE = 'P0002';
  END IF;
  IF p_club_id IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM public.clubs c WHERE c.id = p_club_id) THEN
      RAISE EXCEPTION 'club not found' USING ERRCODE = 'P0002';
    END IF;
    v_club := p_club_id;
  ELSE
    IF char_length(v_name) NOT BETWEEN 2 AND 80 OR v_name ~ '[<>"[:cntrl:]]' THEN
      RAISE EXCEPTION 'bad club name' USING ERRCODE = '22023';
    END IF;
    SELECT co.flag INTO v_flag FROM public.countries co WHERE co.code = p_new_country;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'country not found' USING ERRCODE = 'P0002';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtext('club:' || p_new_country || ':' || public.club_key(v_name)));
    SELECT c.id INTO v_club FROM public.clubs c
     WHERE c.country = p_new_country AND public.club_key(c.name) = public.club_key(v_name)
     ORDER BY c.id LIMIT 1;
    IF v_club IS NULL THEN
      INSERT INTO public.clubs (name, country)
      VALUES (concat_ws(' ', nullif(btrim(v_flag), ''), v_name), p_new_country)
      RETURNING id INTO v_club;
      v_created := true;
    END IF;
  END IF;
  UPDATE public.stickers s
     SET club_id = v_club, proposed_club_name = NULL, proposed_club_country = NULL
   WHERE s.id = p_sticker_id;
  RETURN QUERY SELECT v_club, v_created;
END $$;
REVOKE ALL ON FUNCTION public.set_pending_sticker_club(bigint, bigint, text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_pending_sticker_club(bigint, bigint, text, text) TO service_role;

-- premortem 037: no direct INSERT for members once uploads open (can_upload) — owner only
ALTER POLICY "Allow insert for editors" ON public.clubs WITH CHECK ((SELECT public.is_owner()));
ALTER POLICY "Users with can_upload can insert stickers" ON public.stickers WITH CHECK ((SELECT public.is_owner()));

DO $$ BEGIN
  IF to_regprocedure('public.submit_sticker(bigint,text,smallint,text,double precision,double precision,date,text,uuid)') IS NOT NULL THEN
    RAISE EXCEPTION '037 self-check: the old submit_sticker overload is still there'; END IF;
  IF has_function_privilege('anon','public.submit_sticker(bigint,text,smallint,text,double precision,double precision,date,text,uuid,text,text)','EXECUTE')
     OR NOT has_function_privilege('authenticated','public.submit_sticker(bigint,text,smallint,text,double precision,double precision,date,text,uuid,text,text)','EXECUTE') THEN
    RAISE EXCEPTION '037 self-check: submit_sticker grants'; END IF;
  IF position('submissions are not open yet' in pg_get_functiondef('public.submit_sticker(bigint,text,smallint,text,double precision,double precision,date,text,uuid,text,text)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '037 self-check: 027 member gate lost'; END IF;
  IF has_function_privilege('authenticated','public.set_pending_sticker_club(bigint,bigint,text,text)','EXECUTE')
     OR has_function_privilege('anon','public.set_pending_sticker_club(bigint,bigint,text,text)','EXECUTE') THEN
    RAISE EXCEPTION '037 self-check: set_pending_sticker_club is callable by users'; END IF;
  IF NOT has_function_privilege('anon','public.search_clubs(text)','EXECUTE') THEN
    RAISE EXCEPTION '037 self-check: anon cannot search clubs'; END IF;
END $$;
COMMIT;
