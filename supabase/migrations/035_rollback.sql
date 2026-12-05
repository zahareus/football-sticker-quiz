-- Rollback of 035: new sign-ins stop getting a profile (back to the 01–05.12 bug). Profiles already created stay
-- (deleting them would cascade-break collections/follows the members made since).
BEGIN;
SET LOCAL lock_timeout = '2s';
DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
DROP FUNCTION IF EXISTS public.handle_new_user();
DROP FUNCTION IF EXISTS public.random_nickname();
COMMIT;
