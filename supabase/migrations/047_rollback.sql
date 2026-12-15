-- Rollback of 047: stop deriving city_slug on insert/location edit.
-- The backfilled city_slug values stay: they follow the same rule as the 010 seed and are harmless.
-- To also undo the backfill: UPDATE public.stickers SET city_slug = NULL WHERE id >= 4842 AND <ids from the 047 run>.
BEGIN;
DROP TRIGGER IF EXISTS stickers_city_slug ON public.stickers;
DROP FUNCTION IF EXISTS public.sticker_city_slug_from_location();
COMMIT;
