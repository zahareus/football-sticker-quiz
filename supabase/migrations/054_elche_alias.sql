-- 054: "Elx / Elche" is always stored as "Elche" (Victor 31.12.2026).
-- Nominatim names the city "Elx / Elche" even with accept-language=en, so each upload with GPS from there recreated
-- the city merged on 30.11 and 31.12. The rule sits in the trigger because every upload path goes through it.
-- Only the added regexp_replace differs from the 048 function; the trigger itself is unchanged.
-- Rollback: 054_rollback.sql (restores the 048 function).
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
  -- OpenStreetMap calls Elche "Elx / Elche"; keep one city (054). Before any RETURN, so it always applies.
  NEW.location := regexp_replace(NEW.location, '^\s*Elx\s*/\s*Elche\s*(,|$)', 'Elche\1', 'i');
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

-- self-check: a sticker from another city moved to "Elx / Elche, Spain" lands in Elche; the test row is rolled back
DO $$
DECLARE v_id bigint; v_loc text; v_slug text;
BEGIN
  SELECT id INTO v_id FROM public.stickers WHERE status = 'approved' AND city_slug <> 'elche' ORDER BY id LIMIT 1;
  BEGIN
    UPDATE public.stickers SET location = 'Elx / Elche, Spain' WHERE id = v_id
      RETURNING location, city_slug INTO v_loc, v_slug;
    RAISE EXCEPTION USING ERRCODE = 'ZZ054';
  EXCEPTION WHEN SQLSTATE 'ZZ054' THEN NULL;  -- undoes the test update
  END;
  IF v_loc IS DISTINCT FROM 'Elche, Spain' OR v_slug IS DISTINCT FROM 'elche' THEN
    RAISE EXCEPTION '054: got location %, city_slug %', v_loc, v_slug;
  END IF;
  IF EXISTS (SELECT 1 FROM public.cities WHERE slug = 'elx-elche') THEN
    RAISE EXCEPTION '054: duplicate city exists';
  END IF;
END $$;

COMMIT;
