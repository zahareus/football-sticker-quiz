-- Merge suburb "Sant Joan Despí, Spain" (5 stickers: 5650,5651,5652,5653,5685) into "Barcelona, Spain" (214).
-- Victor's decision 2026-12-19: no suburb cities. The cities row was auto-created by trigger 048 today.
-- Explicit city_slug wins in the 048 trigger, so the UPDATE does not re-create the city.
-- Rollback: INSERT INTO public.cities (slug,name,country_code,lat,lng)
--   VALUES ('sant-joan-despi','Sant Joan Despí','ESP',41.3722055555556,2.05639444444444);
--   UPDATE public.stickers SET location='Sant Joan Despí, Spain', city_slug='sant-joan-despi'
--   WHERE id IN (5650,5651,5652,5653,5685);
-- Known gap: GPS geocoding (js/v3-add.js, Nominatim zoom=10) will name this suburb again for the next sticker
-- from Ciutat Esportiva; trigger 048 will then re-create the city.
BEGIN;
SET LOCAL lock_timeout = '5s';
UPDATE public.stickers SET location = 'Barcelona, Spain', city_slug = 'barcelona'
 WHERE id IN (5650,5651,5652,5653,5685) AND location = 'Sant Joan Despí, Spain';
DELETE FROM public.cities WHERE slug = 'sant-joan-despi';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.stickers WHERE id IN (5650,5651,5652,5653,5685)
        AND location = 'Barcelona, Spain' AND city_slug = 'barcelona') <> 5
  OR EXISTS (SELECT 1 FROM public.stickers WHERE location ILIKE 'Sant Joan Desp%' OR city_slug = 'sant-joan-despi')
  OR EXISTS (SELECT 1 FROM public.cities WHERE slug = 'sant-joan-despi')
  THEN RAISE EXCEPTION 'sant-joan-despi merge: unexpected state'; END IF;
END $$;
COMMIT;
