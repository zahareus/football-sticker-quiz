-- Rollback of 054: the 048 function, without the Elche rule.
-- Needed first if a merge from supabase/data-fixes/*merge-elche* is ever rolled back: 054 rewrites the location text.
BEGIN;
SET LOCAL lock_timeout = '5s';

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

COMMIT;
