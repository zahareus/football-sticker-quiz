-- 034: the owner edits a city on its page (Victor 01.12: "like clubs"), the twin of 025 update_club.
-- Description and icon only: a city's name and URL come from the stickers' `location` text (cities/<slug>.html is
-- cityToSlug(first part of location)), so renaming here would not rename the page. Same checks as update_club.
-- No trigger on cities: the page is rebuilt by Edge Function edit-city → repository_dispatch rebuild-city.
-- Returns the city's name (the key build.js groups stickers by) so the Edge Function can pass it on.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE FUNCTION public.update_city(p_slug text, p_description text, p_icon_url text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_name text;
        v_desc text := nullif(btrim(p_description), '');
        v_icon text := nullif(btrim(p_icon_url), '');
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'owners only' USING ERRCODE = '42501'; END IF;
  SELECT name INTO v_name FROM public.cities WHERE slug = p_slug FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'city not found' USING ERRCODE = 'P0002'; END IF;
  IF v_desc IS NOT NULL AND (char_length(v_desc) > 600 OR v_desc ~ '[<>​-‏‪-‮⁠-⁩﻿]'
                             OR regexp_replace(v_desc, '[\n\r]', '', 'g') ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'description: up to 600 characters, plain text' USING ERRCODE = '22023';
  END IF;
  IF v_icon IS NOT NULL
     AND v_icon !~ '^https://rbmeslzlbsolkxnvesqb\.supabase\.co/storage/v1/object/public/stickers/icons/[A-Za-z0-9_.-]{1,100}$' THEN
    RAISE EXCEPTION 'icon must be a file in stickers/icons/' USING ERRCODE = '22023';
  END IF;
  UPDATE public.cities SET description = v_desc, icon_url = v_icon WHERE slug = p_slug;
  RETURN v_name;
END $$;
REVOKE ALL ON FUNCTION public.update_city(text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_city(text, text, text) TO authenticated;

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.update_city(text, text, text)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.update_city(text, text, text)', 'EXECUTE')
  THEN RAISE EXCEPTION '034: state not as expected - rolled back'; END IF;
END $$;
COMMIT;

-- Rollback (034_rollback.sql): DROP FUNCTION public.update_city(text, text, text);
