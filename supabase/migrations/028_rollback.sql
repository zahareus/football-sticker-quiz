-- Rollback of 028: drop the trigger and helpers; avatars that 028 copied from Google go back to NULL
-- (only where the value still equals the Google photo, so an avatar changed later is kept).
BEGIN;
SET LOCAL lock_timeout = '2s';
DROP TRIGGER IF EXISTS profiles_google_avatar ON public.profiles;
UPDATE public.profiles p SET avatar_url = NULL
 WHERE p.avatar_url IS NOT NULL AND p.avatar_url = public.google_avatar(p.id)
   AND NOT EXISTS (SELECT 1 FROM public.virtual_authors va WHERE va.user_id = p.id);
DROP FUNCTION IF EXISTS public.profiles_google_avatar();
DROP FUNCTION IF EXISTS public.google_avatar(uuid);
COMMIT;
