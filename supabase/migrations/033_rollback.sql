-- Rollback of 033: profiles readable in full again, the 5 policies back to their inline EXISTS checks (as before 033).
BEGIN;
SET LOCAL lock_timeout = '2s';
GRANT SELECT ON public.profiles TO anon, authenticated;

ALTER POLICY "Users with can_upload can insert stickers" ON public.stickers
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.can_upload = true));
ALTER POLICY "Allow editors to update stickers" ON public.stickers
  USING (auth.uid() IN (SELECT profiles.id FROM public.profiles WHERE profiles.can_edit = true))
  WITH CHECK (auth.uid() IN (SELECT profiles.id FROM public.profiles WHERE profiles.can_edit = true));
ALTER POLICY "Allow editors to update clubs" ON public.clubs
  USING (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.can_edit = true))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.can_edit = true));
ALTER POLICY "Allow insert for editors" ON public.clubs
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.can_upload = true));
ALTER POLICY "Users with can_upload can upload files" ON storage.objects
  WITH CHECK (bucket_id = 'stickers' AND EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.can_upload = true));

DROP FUNCTION IF EXISTS public.can_upload_me();
DROP FUNCTION IF EXISTS public.can_edit_me();
COMMIT;
