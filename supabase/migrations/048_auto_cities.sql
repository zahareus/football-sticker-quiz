-- 048: a new city creates itself (Victor 15.12.2026: "users will add from different cities").
-- After 010 nothing inserted into public.cities, so the first sticker from a new city got city_slug NULL (047):
-- no city-map marker, no follow, no country in the collections list, no city link on its page.
-- Now, when an APPROVED sticker's city is not in cities, the trigger adds the row and sets city_slug.
-- Pending stickers do not create cities (a rejected free-text location must not leave a city behind); the
-- city appears on approval, because the trigger also runs on UPDATE OF status.
-- Match by slug, not by name: the same rule as cityToSlug() in scripts/seo-helpers.js (NFD, drop accents,
-- special letters, lower, non-alnum -> '-'), so "Dusseldorf" and "Düsseldorf" are one city and the slug equals the
-- /cities/<slug>.html the generators write. A slug that comes out empty (e.g. a non-Latin name) -> NULL.
-- Country: the text after the first comma matched to countries.name (all 16 countries in use match, 15.12).
-- The city PAGE still appears from the 2nd sticker (generators group by location text); crest and description
-- stay empty until set on the page.
-- An explicit city_slug still wins (047). Errors are swallowed: a city must never block an upload or an approval.
-- Rollback: 048_rollback.sql (restores the 047 function and trigger).
BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE OR REPLACE FUNCTION public.city_slug_of(p_name text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = ''
AS $$
  SELECT nullif(btrim(regexp_replace(lower(
           replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(
             regexp_replace(normalize(coalesce(p_name, ''), NFD), '[̀-ͯ]', '', 'g'),
             'ı','i'),'İ','i'),'ł','l'),'Ł','l'),'ß','ss'),'æ','ae'),'Æ','ae'),'ø','o'),'Ø','o'),'œ','oe'),'Œ','oe'),
             'đ','d'),'Đ','d'),'ð','d'),'Ð','d'),'þ','th'),'Þ','th')),
         '[^a-z0-9]+', '-', 'g'), '-'), '')
$$;

CREATE OR REPLACE FUNCTION public.sticker_city_slug_from_location()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_name text; v_slug text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.city_slug IS DISTINCT FROM OLD.city_slug THEN RETURN NEW; END IF;        -- explicit value wins
    IF NEW.location IS NOT DISTINCT FROM OLD.location AND NEW.city_slug IS NOT NULL THEN
      RETURN NEW;                                                                   -- status change, city known
    END IF;
  ELSIF NEW.city_slug IS NOT NULL THEN
    RETURN NEW;                                                                     -- explicit value on insert
  END IF;
  v_name := btrim(split_part(coalesce(NEW.location, ''), ',', 1));
  v_slug := public.city_slug_of(v_name);
  IF v_slug IS NULL OR v_slug !~ '^[a-z0-9-]+$' THEN
    NEW.city_slug := NULL; RETURN NEW;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.cities c WHERE c.slug = v_slug) THEN
    IF NEW.status IS DISTINCT FROM 'approved' THEN
      NEW.city_slug := NULL; RETURN NEW;                                            -- wait for approval
    END IF;
    INSERT INTO public.cities (slug, name, country_code, lat, lng)
    VALUES (v_slug, v_name,
            (SELECT co.code FROM public.countries co
              WHERE lower(co.name) = lower(btrim(split_part(NEW.location, ',', 2))) LIMIT 1),
            NEW.latitude, NEW.longitude)
    ON CONFLICT (slug) DO NOTHING;
  END IF;
  NEW.city_slug := v_slug;
  RETURN NEW;
EXCEPTION WHEN OTHERS THEN
  RETURN NEW;  -- never block a sticker write
END $$;

REVOKE ALL ON FUNCTION public.sticker_city_slug_from_location() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS stickers_city_slug ON public.stickers;
CREATE TRIGGER stickers_city_slug BEFORE INSERT OR UPDATE OF location, status ON public.stickers
  FOR EACH ROW EXECUTE FUNCTION public.sticker_city_slug_from_location();

-- self-checks: the SQL slug equals the slug of every existing city, and every located sticker is resolved
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.cities WHERE public.city_slug_of(name) IS DISTINCT FROM slug) THEN
    RAISE EXCEPTION '048: city_slug_of() disagrees with existing city slugs';
  END IF;
  IF EXISTS (SELECT 1 FROM public.stickers s WHERE s.location IS NOT NULL AND s.status = 'approved'
              AND s.city_slug IS DISTINCT FROM public.city_slug_of(btrim(split_part(s.location, ',', 1)))) THEN
    RAISE EXCEPTION '048: approved stickers whose city_slug is not the slug of their location';
  END IF;
END $$;

COMMIT;
