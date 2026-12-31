-- Sticker 5690 was uploaded 20.12 with "Elx / Elche, Spain", which recreated the city merged on 2026-11-30.
-- Move it to "Elche, Spain" and drop the duplicate. Victor's decision 2026-12-31.
-- Rollback: INSERT INTO cities (slug,name,country_code,lat,lng)
--   VALUES ('elx-elche','Elx / Elche','ESP',38.2873361111111,-0.552838888888889);
--   UPDATE stickers SET location='Elx / Elche, Spain', city_slug='elx-elche' WHERE id=5690;
BEGIN;
SET LOCAL lock_timeout = '5s';
UPDATE public.stickers SET location = 'Elche, Spain', city_slug = 'elche'
 WHERE id = 5690 AND location = 'Elx / Elche, Spain';
DELETE FROM public.cities WHERE slug = 'elx-elche';
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stickers WHERE id = 5690 AND city_slug = 'elche' AND location = 'Elche, Spain')
  OR EXISTS (SELECT 1 FROM public.stickers WHERE location ILIKE 'Elx%' OR city_slug = 'elx-elche')
  OR EXISTS (SELECT 1 FROM public.cities WHERE slug = 'elx-elche')
  THEN RAISE EXCEPTION 'elche merge 5690: unexpected state'; END IF;
END $$;
COMMIT;
