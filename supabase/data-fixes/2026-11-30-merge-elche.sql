-- Merge "Elx / Elche, Spain" (7 stickers) into "Elche, Spain" (6). Victor's decision 2026-11-30.
-- No triggers on stickers. Rollback: UPDATE ... SET location='Elx / Elche, Spain', city_slug=<re-inserted 'elx-elche'>
-- for ids listed in the commit message.
BEGIN;
SET LOCAL lock_timeout = '5s';
UPDATE public.stickers SET location = 'Elche, Spain', city_slug = 'elche'
 WHERE location = 'Elx / Elche, Spain';
DELETE FROM public.cities WHERE slug = 'elx-elche';
UPDATE public.cities c SET lat = a.lat, lng = a.lng
  FROM (SELECT round(avg(latitude)::numeric, 5)::float8 lat, round(avg(longitude)::numeric, 5)::float8 lng
          FROM public.stickers WHERE city_slug = 'elche' AND latitude IS NOT NULL) a
 WHERE c.slug = 'elche';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.stickers WHERE city_slug = 'elche') <> 13
  OR EXISTS (SELECT 1 FROM public.stickers WHERE location = 'Elx / Elche, Spain')
  THEN RAISE EXCEPTION 'elche merge: unexpected counts'; END IF;
END $$;
COMMIT;
