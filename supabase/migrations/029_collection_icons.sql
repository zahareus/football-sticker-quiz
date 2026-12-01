-- 029: a collection can have its own image as its icon (Victor 01.12), safely. Premortem 01.12 applied.
-- 0. BEFORE this file: bucket collection-icons is created through the Storage API (direct SQL on storage.buckets is
--    guarded, see 020): public, file_size_limit 2097152, allowed_mime_types image/webp, image/png, image/jpeg.
-- 1. A member uploads only into their own folder <auth.uid()>/; an owner also into a virtual author's folder (Act as);
--    at most 20 files per folder. All of it through a SECURITY DEFINER helper: the policy itself reads no table that
--    authenticated cannot read (a plain subquery on owners/virtual_authors would break EVERY storage insert, 018:25).
--    No UPDATE/DELETE policies: files are written once under a fresh name (no upsert); replaced ones stay (ponytail).
-- 2. collections.icon_url (create_collection/update_collection took ANY url until now) must be NULL or a file in the
--    collection owner's folder of this bucket; checked by a trigger, so every write path is covered.
-- Rollback: 029_rollback.sql.
BEGIN;
SET LOCAL lock_timeout = '2s';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM storage.buckets WHERE id = 'collection-icons' AND public AND file_size_limit = 2097152
                   AND allowed_mime_types @> ARRAY['image/webp', 'image/png', 'image/jpeg']
                   AND allowed_mime_types <@ ARRAY['image/webp', 'image/png', 'image/jpeg']) THEN
    RAISE EXCEPTION '029: create bucket collection-icons through the Storage API first (public, 2 MB, webp/png/jpeg)';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.can_write_icon_folder(p_folder text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT (SELECT auth.uid()) IS NOT NULL
     AND (p_folder = (SELECT auth.uid())::text
          OR (public.is_owner() AND EXISTS (SELECT 1 FROM public.virtual_authors va WHERE va.user_id::text = p_folder)))
     AND (SELECT count(*) FROM storage.objects o
           WHERE o.bucket_id = 'collection-icons' AND o.name LIKE p_folder || '/%') < 20;
$$;
REVOKE ALL ON FUNCTION public.can_write_icon_folder(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_write_icon_folder(text) TO authenticated;

DROP POLICY IF EXISTS "Members upload own collection icons" ON storage.objects;
CREATE POLICY "Members upload own collection icons" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'collection-icons'
    AND name ~ '^[0-9a-f-]{36}/[A-Za-z0-9_-]{1,64}\.(webp|png|jpe?g)$'
    AND public.can_write_icon_folder(split_part(name, '/', 1))
  );

CREATE OR REPLACE FUNCTION public.collections_icon_url_check()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  NEW.icon_url := nullif(btrim(NEW.icon_url), '');
  IF NEW.icon_url IS NOT NULL AND NEW.icon_url !~ (
       '^https://rbmeslzlbsolkxnvesqb\.supabase\.co/storage/v1/object/public/collection-icons/'
       || NEW.owner_id::text || '/[A-Za-z0-9_-]{1,64}\.(webp|png|jpe?g)$') THEN
    RAISE EXCEPTION 'icon must be an image uploaded for this collection' USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.collections_icon_url_check() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS collections_icon_url_check ON public.collections;
CREATE TRIGGER collections_icon_url_check BEFORE INSERT OR UPDATE OF icon_url, owner_id ON public.collections
  FOR EACH ROW EXECUTE FUNCTION public.collections_icon_url_check();

DO $$
DECLARE v_bad int;
BEGIN
  IF EXISTS (SELECT 1 FROM public.collections WHERE icon_url IS NOT NULL) THEN
    RAISE EXCEPTION '029 self-check: a collection already has an icon_url, review it before applying';
  END IF;
  -- the existing upload policies must not read tables authenticated cannot read (premortem 01.12, failure 1)
  SELECT count(*) INTO v_bad FROM pg_policies
   WHERE schemaname = 'storage' AND tablename = 'objects'
     AND coalesce(with_check, '') ~ '(public\.)?(owners|virtual_authors)\M' AND with_check !~ 'is_owner\(\)';
  IF v_bad <> 0 THEN RAISE EXCEPTION '029 self-check: a storage policy reads owners/virtual_authors directly'; END IF;
END $$;
COMMIT;
