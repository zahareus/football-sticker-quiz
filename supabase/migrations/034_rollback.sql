-- Rollback of 034: cities can no longer be edited from the site. Descriptions and icons already saved stay.
-- Revert js/v3-owner.js (city branch) and undeploy edit-city in the same step.
BEGIN;
SET LOCAL lock_timeout = '2s';
DROP FUNCTION IF EXISTS public.update_city(text, text, text);
COMMIT;
