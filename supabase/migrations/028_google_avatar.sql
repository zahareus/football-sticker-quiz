-- 028: a member signed in with Google shows their Google photo as the avatar (Victor 01.12: the photo is the square
-- profile cover). Until now profiles.avatar_url stayed NULL for every real member (0 of 24); only the top bar read the
-- photo from auth metadata. Fills NULL avatars once from auth.users and on every new profile; a set avatar is never
-- overwritten (virtual authors keep theirs). Members cannot write avatar_url themselves (no column UPDATE grant).
-- Rollback: 028_rollback.sql.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.google_avatar(p_user uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT v FROM (
    SELECT coalesce(u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture') AS v
      FROM auth.users u WHERE u.id = p_user
  ) x WHERE v ~ '^https://[^\s"''<>]+$' AND length(v) <= 1000;
$$;
REVOKE ALL ON FUNCTION public.google_avatar(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.profiles_google_avatar()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NEW.avatar_url IS NULL THEN
    NEW.avatar_url := public.google_avatar(NEW.id);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.profiles_google_avatar() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_google_avatar ON public.profiles;
CREATE TRIGGER profiles_google_avatar BEFORE INSERT ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.profiles_google_avatar();

UPDATE public.profiles p SET avatar_url = public.google_avatar(p.id)
 WHERE p.avatar_url IS NULL AND public.google_avatar(p.id) IS NOT NULL;

DO $$
DECLARE v_left int;
BEGIN
  SELECT count(*) INTO v_left FROM public.profiles p
   WHERE p.avatar_url IS NULL AND public.google_avatar(p.id) IS NOT NULL;
  IF v_left <> 0 THEN RAISE EXCEPTION '028 self-check: % profiles still without their Google photo', v_left; END IF;
  IF EXISTS (SELECT 1 FROM public.profiles p JOIN public.virtual_authors va ON va.user_id = p.id
              WHERE p.avatar_url NOT LIKE 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/avatars/%') THEN
    RAISE EXCEPTION '028 self-check: a virtual author lost their avatar';
  END IF;
END $$;
COMMIT;
