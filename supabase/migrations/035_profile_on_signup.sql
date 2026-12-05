-- 035: every new sign-in gets a profiles row, made by the database (trigger on auth.users).
-- Why: the legacy site inserted the row on first login (shared.js, random "Adjective Noun" nickname); the 3.0 pages
-- never do, so the first member after the launch (03.12) had no profile: update_profile → "profile not found", and
-- collections / follows / reports / guesses / notifications all need profiles(id) (FKs) → nothing saved for them.
-- Same nickname as legacy (not the Google name: real names stay private until the member sets one in Edit profile).
-- The Google photo comes from the existing BEFORE INSERT trigger profiles_google_avatar (028).
-- Virtual authors (email v-<handle>@virtual.invalid) are skipped: create-virtual-author and seed-virtual-authors.mjs
-- insert their own profile with a handle. ON CONFLICT covers any other path that inserts first.
-- A failure here must never block sign-in: it is caught and logged as a WARNING.
BEGIN;
SET LOCAL lock_timeout = '2s';

-- same words as shared.js CONFIG.NICKNAME_ADJECTIVES / NICKNAME_NOUNS
CREATE FUNCTION public.random_nickname()
RETURNS text
LANGUAGE sql
VOLATILE
SET search_path = ''
AS $$
  SELECT (ARRAY['Fast','Quick','Happy','Silent','Blue','Red','Green','Golden','Iron','Clever','Brave','Wise',
                'Lucky','Shiny','Dark','Light','Great','Tiny','Magic'])[1 + floor(random() * 19)::int]
      || ' ' ||
         (ARRAY['Fox','Wolf','Mouse','Tiger','Car','Tree','Eagle','Lion','Shark','Puma','Star','Moon','Sun',
                'River','Stone','Blade','Bear','Horse','Ship'])[1 + floor(random() * 19)::int];
$$;
REVOKE ALL ON FUNCTION public.random_nickname() FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.handle_new_user()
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
    v_nick := public.random_nickname();
    INSERT INTO public.profiles (id, username, display_name, updated_at)
    VALUES (NEW.id, v_nick, v_nick, now())
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'handle_new_user: no profile for %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- backfill: real users who signed in under 3.0 without a profile (1 on 05.12). Virtual ones are never touched.
WITH missing AS (
  SELECT u.id, public.random_nickname() AS nick
    FROM auth.users u
   WHERE NOT EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = u.id)
     AND coalesce(u.email, '') NOT LIKE 'v-%@virtual.invalid' AND coalesce(u.raw_app_meta_data->>'virtual', '') <> 'true'
)
INSERT INTO public.profiles (id, username, display_name, updated_at)
SELECT id, nick, nick, now() FROM missing
ON CONFLICT (id) DO NOTHING;

COMMIT;
