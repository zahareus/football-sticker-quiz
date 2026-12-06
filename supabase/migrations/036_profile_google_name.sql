-- 036: a new member's profile name = their Google account name (Victor 06.12: the random "Adjective Noun" from 035 is a bad option).
-- The Google name is user-controlled, so it passes the same rules as update_profile (1-40 chars, no markup / control / bidi,
-- not reading as the site itself); a name that fails, or no name at all, falls back to random_nickname().
-- Backfill: the one member who got a 035 nickname (03.12 sign-in, profile untouched since) gets the Google name.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_nick text;
BEGIN
  -- email, not app_metadata: GoTrue writes app_metadata.virtual in a separate UPDATE after this INSERT
  IF NEW.email LIKE 'v-%@virtual.invalid' OR coalesce(NEW.raw_app_meta_data->>'virtual', '') = 'true' THEN RETURN NEW; END IF;
  BEGIN
    v_nick := btrim(coalesce(nullif(btrim(NEW.raw_user_meta_data->>'full_name'), ''), NEW.raw_user_meta_data->>'name'));
    -- same rules as update_profile: the Google name is whatever the member typed there
    IF v_nick IS NULL OR char_length(v_nick) NOT BETWEEN 1 AND 40
       OR v_nick ~ '[<>"[:cntrl:]​-‏‪-‮⁠-⁩﻿]'
       OR lower(regexp_replace(v_nick, '[^[:alnum:]]', '', 'g')) ~ '(stickerhunt|admin|moderator|support)' THEN
      v_nick := public.random_nickname();
    END IF;
    INSERT INTO public.profiles (id, username, display_name, updated_at)
    VALUES (NEW.id, v_nick, v_nick, now())
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'handle_new_user: no profile for %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

-- backfill: 035 nicknames still untouched (display_name = username, "Adjective Noun", no handle), signed in under 3.0
WITH g AS (
  SELECT u.id, btrim(u.raw_user_meta_data->>'full_name') AS gname
    FROM auth.users u
   WHERE u.created_at >= '2026-12-01' AND coalesce(u.email, '') NOT LIKE 'v-%@virtual.invalid'
)
UPDATE public.profiles p
   SET display_name = g.gname, username = g.gname, updated_at = now()
  FROM g
 WHERE g.id = p.id
   AND p.display_name = p.username AND p.display_name ~ '^[A-Z][a-z]+ [A-Z][a-z]+$' AND p.handle IS NULL
   AND char_length(g.gname) BETWEEN 1 AND 40
   AND g.gname !~ '[<>"[:cntrl:]​-‏‪-‮⁠-⁩﻿]'
   AND lower(regexp_replace(g.gname, '[^[:alnum:]]', '', 'g')) !~ '(stickerhunt|admin|moderator|support)';

COMMIT;
