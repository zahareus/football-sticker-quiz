-- Rollback 053. can_upload was true for the owner only.
BEGIN;
SET LOCAL lock_timeout = '2s';
ALTER TABLE public.profiles ADD COLUMN can_upload boolean DEFAULT false;
REVOKE SELECT (can_upload) ON public.profiles FROM anon, authenticated;
UPDATE public.profiles SET can_upload = true WHERE id IN (SELECT user_id FROM public.owners);
CREATE FUNCTION public.can_upload_me() RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO ''
AS $$ SELECT coalesce((SELECT p.can_upload FROM public.profiles p WHERE p.id = (SELECT auth.uid())), false) $$;
REVOKE ALL ON FUNCTION public.can_upload_me() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_upload_me() TO authenticated, service_role;
DROP POLICY "Owner uploads club and city icons" ON storage.objects;
CREATE POLICY "Users with can_upload can upload files" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'stickers' AND (SELECT public.can_upload_me()));
CREATE EXTENSION hypopg WITH SCHEMA public;
CREATE EXTENSION index_advisor WITH SCHEMA public;
COMMIT;
