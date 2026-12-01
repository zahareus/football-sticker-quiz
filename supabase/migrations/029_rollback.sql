-- Rollback of 029: members can no longer upload icons; the URL check goes away. icon_url values are KEPT (premortem:
-- clearing them destroys members' choices); the site shows an icon image only from the collection-icons bucket
-- (SH.colIcon), so nothing else can appear. The bucket and its files stay; remove them via the Storage API if wanted.
BEGIN;
SET LOCAL lock_timeout = '2s';
DROP POLICY IF EXISTS "Members upload own collection icons" ON storage.objects;
DROP FUNCTION IF EXISTS public.can_write_icon_folder(text);
DROP TRIGGER IF EXISTS collections_icon_url_check ON public.collections;
DROP FUNCTION IF EXISTS public.collections_icon_url_check();
COMMIT;
