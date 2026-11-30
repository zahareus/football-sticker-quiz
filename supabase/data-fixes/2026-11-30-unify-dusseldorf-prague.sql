-- Unify location spellings (Victor's decision 2026-11-30): majority form, matches COUNTRY_NAMES.
-- 'Düsseldorf, Germany' (2) and 'Dusseldorf, Germany' (64) wrote the same /cities/dusseldorf.html.
-- 'Prague, Czechia' (22) vs 'Prague, Czech Republic' (128) split the "Also found in" strip.
-- city_slug is already dusseldorf / prague for all of them. No triggers on stickers.
BEGIN;
SET LOCAL lock_timeout = '5s';
UPDATE public.stickers SET location = 'Dusseldorf, Germany' WHERE location = 'Düsseldorf, Germany';
UPDATE public.stickers SET location = 'Prague, Czech Republic' WHERE location = 'Prague, Czechia';
DO $$ BEGIN
  IF (SELECT count(*) FROM public.stickers WHERE location = 'Dusseldorf, Germany') <> 66
  OR (SELECT count(*) FROM public.stickers WHERE location = 'Prague, Czech Republic') <> 150
  THEN RAISE EXCEPTION 'unify: unexpected counts'; END IF;
END $$;
COMMIT;
