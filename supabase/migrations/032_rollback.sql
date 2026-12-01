-- Rollback of 032: avatars can no longer be changed from the site. Avatars already set stay (they are valid images in
-- the actor's own folder). Revert js/v3-people.js (Edit profile avatar field) in the same step.
BEGIN;
SET LOCAL lock_timeout = '2s';
DROP FUNCTION IF EXISTS public.set_avatar(text, uuid);
COMMIT;
