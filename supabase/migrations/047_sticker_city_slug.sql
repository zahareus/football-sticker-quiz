-- 047: every sticker gets stickers.city_slug from its location, not only the 2637 that 010 seeded.
-- 010 left new uploads NULL "until 3.0 submit_sticker sets it", and nothing ever did: 290 approved stickers
-- (287 of 292 in Vienna, ids from 4842 on) had no city link on their page, no marker on the city map
-- (js/v3-city-map.js asks city_slug) and were missing from city follows (v3-home.js, v3-app.js). Victor 15.12.2026.
-- A trigger rather than a change in submit_sticker: it also covers location edits and any other insert path.
-- Rule = the one every existing row already obeys (checked 15.12: 0 mismatches): city = text before the first
-- comma, matched case-insensitively to cities.name. No match -> NULL (a city is not created here).
-- The trigger swallows errors: a city lookup must never block an upload.
-- Backfill does not fire stickers_page_jobs (that one is UPDATE OF status, club_id).
-- Known gap: a city that is not in public.cities stays NULL (nothing inserts cities since 010).
-- Rollback: 047_rollback.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.sticker_city_slug_from_location()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND NEW.location IS NOT DISTINCT FROM OLD.location THEN
    RETURN NEW;
  END IF;
  -- an explicit value wins (data-fixes such as merge-elche set location and city_slug together)
  IF (TG_OP = 'INSERT' AND NEW.city_slug IS NOT NULL)
     OR (TG_OP = 'UPDATE' AND NEW.city_slug IS DISTINCT FROM OLD.city_slug) THEN
    RETURN NEW;
  END IF;
  NEW.city_slug := (SELECT c.slug FROM public.cities c
                     WHERE lower(c.name) = lower(btrim(split_part(NEW.location, ',', 1)))
                     LIMIT 1);
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;  -- never block a sticker write
END $$;

REVOKE ALL ON FUNCTION public.sticker_city_slug_from_location() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS stickers_city_slug ON public.stickers;
CREATE TRIGGER stickers_city_slug BEFORE INSERT OR UPDATE OF location ON public.stickers
  FOR EACH ROW EXECUTE FUNCTION public.sticker_city_slug_from_location();

-- backfill. Pages are NOT queued in page_jobs (premortem 15.12: each sticker job also rebuilds its club and
-- country pages, 287 Vienna jobs would hold the queue ~30 min ahead of fresh approvals); instead run
-- sweep-city-maps.yml by hand per city (STICKER_PAGE_ONLY=1).
UPDATE public.stickers s SET city_slug = c.slug
  FROM public.cities c
 WHERE s.city_slug IS NULL AND s.location IS NOT NULL
   AND lower(c.name) = lower(btrim(split_part(s.location, ',', 1)));

-- self-check: the rule holds for every located sticker whose city exists
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.stickers s JOIN public.cities c
               ON lower(c.name) = lower(btrim(split_part(s.location, ',', 1)))
              WHERE s.city_slug IS DISTINCT FROM c.slug) THEN
    RAISE EXCEPTION '047: stickers whose city_slug does not match their location';
  END IF;
END $$;

COMMIT;
