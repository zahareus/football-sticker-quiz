-- 053: profiles.can_upload is gone. Since 3.0 members upload to stickers-pending; only the site owner writes to the
-- public `stickers` bucket (club and city icons, js/v3-owner.js), so the policy asks is_owner() directly.
-- Also drops hypopg and index_advisor, left from index diagnostics.
BEGIN;
SET LOCAL lock_timeout = '2s';
DROP POLICY "Users with can_upload can upload files" ON storage.objects;
CREATE POLICY "Owner uploads club and city icons" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'stickers' AND (SELECT public.is_owner()));
DROP FUNCTION public.can_upload_me();
ALTER TABLE public.profiles DROP COLUMN can_upload;
DROP EXTENSION index_advisor;
DROP EXTENSION hypopg;
COMMIT;
