-- 024: profile edit + own stickers that are not on the site (for /me.html, package 2.3).
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: SPEC.md §5 "Profile": "Edit profile": name, country, sign out (account deletion: later, needs an
-- Edge Function for auth.users + "Former member"). Clients may UPDATE only (username, updated_at) on
-- profiles (008): display_name and country go through this function, nothing else is widened.
--   * update_profile(p_display_name, p_country): name 1-40 chars without < > " control or invisible chars, not
--     a reserved name for members; country (always passed: no default, so a name edit cannot wipe it) NULL or
--     an existing countries.code. Act-as aware (virtual authors edited by the owner).
--   * my_stickers(): the actor's pending and rejected stickers (approved ones are public via REST).

BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE FUNCTION public.update_profile(p_display_name text, p_country text, p_act_as uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as);
        v_name text := btrim(p_display_name);
        v_country text := upper(nullif(btrim(p_country), ''));
BEGIN
  -- no markup, no control or invisible/bidi characters (Cf: "Stick\u200BerHunt", RTL overrides)
  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 1 AND 40
     OR v_name ~ '[<>"[:cntrl:]\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]' THEN
    RAISE EXCEPTION 'name: 1-40 characters' USING ERRCODE = '22023';
  END IF;
  -- names that read as the site itself: members only (the owner names virtual authors freely)
  IF NOT public.is_owner()
     AND lower(regexp_replace(v_name, '[^[:alnum:]]', '', 'g')) ~ '(stickerhunt|admin|moderator|support)' THEN
    RAISE EXCEPTION 'name reserved' USING ERRCODE = '22023';
  END IF;
  IF v_country IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.countries WHERE code = v_country) THEN
    RAISE EXCEPTION 'unknown country' USING ERRCODE = '22023';
  END IF;
  UPDATE public.profiles SET display_name = v_name, country = v_country, updated_at = now() WHERE id = v_actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'profile not found' USING ERRCODE = 'P0002'; END IF;
END $$;
REVOKE ALL ON FUNCTION public.update_profile(text, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_profile(text, text, uuid) TO authenticated;

CREATE FUNCTION public.my_stickers(p_act_as uuid DEFAULT NULL)
RETURNS TABLE (id bigint, club_name text, image_url text, status text, location text, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.id, c.name, s.image_url, s.status, s.location, s.created_at
    FROM public.stickers s LEFT JOIN public.clubs c ON c.id = s.club_id
   WHERE s.author_id = public.current_actor(p_act_as) AND s.status <> 'approved'
   ORDER BY s.created_at DESC
   LIMIT 200;
$$;
REVOKE ALL ON FUNCTION public.my_stickers(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_stickers(uuid) TO authenticated;

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.update_profile(text, text, uuid)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.my_stickers(uuid)', 'EXECUTE')
  OR has_column_privilege('authenticated', 'public.profiles', 'display_name', 'UPDATE')
  OR has_column_privilege('authenticated', 'public.profiles', 'country', 'UPDATE')
  THEN RAISE EXCEPTION '024: state not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback:
-- BEGIN; DROP FUNCTION public.update_profile(text, text, uuid); DROP FUNCTION public.my_stickers(uuid); COMMIT;
