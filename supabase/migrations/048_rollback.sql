-- Rollback of 048: back to the 047 trigger (matches existing cities only, never creates one).
-- Cities 048 created stay (harmless rows; delete by hand if unwanted). city_slug_of() is dropped.
BEGIN;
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

DROP FUNCTION IF EXISTS public.city_slug_of(text);
COMMIT;
