-- Rollback of 036: back to the 035 trigger (random nickname for every new member). Names already set stay.
BEGIN;
SET LOCAL lock_timeout = '2s';
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v_nick text;
BEGIN
  IF NEW.email LIKE 'v-%@virtual.invalid' OR coalesce(NEW.raw_app_meta_data->>'virtual', '') = 'true' THEN RETURN NEW; END IF;
  BEGIN
    v_nick := public.random_nickname();
    INSERT INTO public.profiles (id, username, display_name, updated_at) VALUES (NEW.id, v_nick, v_nick, now())
    ON CONFLICT (id) DO NOTHING;
  EXCEPTION WHEN others THEN
    RAISE WARNING 'handle_new_user: no profile for %: %', NEW.id, SQLERRM;
  END;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
COMMIT;
