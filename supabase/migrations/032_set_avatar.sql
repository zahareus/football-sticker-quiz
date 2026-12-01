-- 032: a member (and the owner for a virtual author, via Act as) sets their own avatar (Victor 01.12: "Edit profile
-- must let me change the avatar"). Members cannot write profiles.avatar_url (no column grant), so one RPC does it.
-- The image is uploaded to the collection-icons bucket, the actor's own folder (029 policy: own folder, or the owner
-- into a virtual author's; images only, 2 MB, at most 20 files a folder). Only a new image is accepted (no "remove": a virtual author
-- has no Google photo to fall back to, so removing would wipe its avatar). Rollback: 032_rollback.sql.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.set_avatar(p_url text, p_act_as uuid DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as);
        v_base text := 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/collection-icons/';
        v_url text := nullif(btrim(p_url), '');
BEGIN
  IF v_actor IS NULL THEN RAISE EXCEPTION 'sign in' USING ERRCODE = '42501'; END IF;
  IF v_url IS NULL THEN RAISE EXCEPTION 'avatar must be an image' USING ERRCODE = '22023'; END IF;
  BEGIN
    IF left(v_url, length(v_base)) <> v_base
       OR substr(v_url, length(v_base) + 1) !~ ('^' || v_actor::text || '/[A-Za-z0-9_-]{1,64}\.(webp|png|jpe?g)$') THEN
      RAISE EXCEPTION 'avatar must be an image uploaded for this profile' USING ERRCODE = '22023';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM storage.objects
                    WHERE bucket_id = 'collection-icons' AND name = substr(v_url, length(v_base) + 1)) THEN
      RAISE EXCEPTION 'image not uploaded' USING ERRCODE = 'P0002';
    END IF;
  END;
  UPDATE public.profiles SET avatar_url = v_url, updated_at = now() WHERE id = v_actor;
  RETURN v_url;
END $$;
REVOKE ALL ON FUNCTION public.set_avatar(text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_avatar(text, uuid) TO authenticated;

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.set_avatar(text, uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION '032 self-check: anon can execute'; END IF;
END $$;
COMMIT;
