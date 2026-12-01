-- 033: close public read of profiles.can_upload / can_edit (planned for 3.0 in SPEC 009, deferred 01.12; BACKLOG "Security").
--
-- Today anon and authenticated may SELECT every profiles column, so anyone can list who holds upload/edit rights.
-- A plain column REVOKE would break 5 RLS policies that read these columns as the invoker (permission denied):
--   stickers  "Users with can_upload can insert stickers"   (INSERT, authenticated)
--   stickers  "Allow editors to update stickers"             (UPDATE, public)
--   clubs     "Allow editors to update clubs"                (UPDATE, authenticated)
--   clubs     "Allow insert for editors"                     (INSERT, authenticated; reads can_upload)
--   storage.objects "Users with can_upload can upload files" (INSERT, authenticated, bucket stickers)
-- So: two SECURITY DEFINER helpers that answer only for the caller, the 5 policies rewritten to them (same logic),
-- then table-level SELECT replaced by a column list without can_*. service_role and postgres keep full access.
--
-- Readers of can_* outside policies (checked 01.12): upload.js, upload-batch.js, club-create.js (pages 301 to /add.html),
-- api/enrich-club.js (only caller club-create.html, redirected), old templates/club-page.html + sticker-page.html
-- (no generated page uses them: 0 hits in stickers/ clubs/ countries/ cities/ collections/). No client selects profiles.*.
-- New columns added to profiles later are NOT readable by anon/authenticated until granted here on purpose.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.can_upload_me()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT coalesce((SELECT p.can_upload FROM public.profiles p WHERE p.id = (SELECT auth.uid())), false) $$;

CREATE OR REPLACE FUNCTION public.can_edit_me()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $$ SELECT coalesce((SELECT p.can_edit FROM public.profiles p WHERE p.id = (SELECT auth.uid())), false) $$;

REVOKE ALL ON FUNCTION public.can_upload_me(), public.can_edit_me() FROM PUBLIC;
-- anon too: "Allow editors to update stickers" is for role public, its USING runs for anon and must answer false, not error
GRANT EXECUTE ON FUNCTION public.can_upload_me(), public.can_edit_me() TO anon, authenticated;

ALTER POLICY "Users with can_upload can insert stickers" ON public.stickers WITH CHECK ((SELECT public.can_upload_me()));
ALTER POLICY "Allow editors to update stickers" ON public.stickers USING ((SELECT public.can_edit_me())) WITH CHECK ((SELECT public.can_edit_me()));
ALTER POLICY "Allow editors to update clubs" ON public.clubs USING ((SELECT public.can_edit_me())) WITH CHECK ((SELECT public.can_edit_me()));
ALTER POLICY "Allow insert for editors" ON public.clubs WITH CHECK ((SELECT public.can_upload_me()));
ALTER POLICY "Users with can_upload can upload files" ON storage.objects
  WITH CHECK (bucket_id = 'stickers' AND (SELECT public.can_upload_me()));

REVOKE SELECT ON public.profiles FROM anon, authenticated;
GRANT SELECT (id, username, updated_at, handle, display_name, avatar_url, country, karma) ON public.profiles TO anon, authenticated;

DO $$ BEGIN
  IF has_column_privilege('anon', 'public.profiles', 'can_upload', 'SELECT')
  OR has_column_privilege('authenticated', 'public.profiles', 'can_edit', 'SELECT')
  OR NOT has_column_privilege('anon', 'public.profiles', 'display_name', 'SELECT')
  OR NOT has_column_privilege('authenticated', 'public.profiles', 'avatar_url', 'SELECT')
  THEN RAISE EXCEPTION '033: profiles column grants not as expected'; END IF;
END $$;
COMMIT;
