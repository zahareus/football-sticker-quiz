-- Rollback of 031: no more review notifications; existing review_new rows are deleted (the kind is not allowed again).
BEGIN;
SET LOCAL lock_timeout = '2s';
DROP TRIGGER IF EXISTS stickers_review_new ON public.stickers;
DROP FUNCTION IF EXISTS public.notify_review_new();
DELETE FROM public.notifications WHERE kind = 'review_new';
ALTER TABLE public.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind = ANY (ARRAY['new_follower', 'club_named', 'sticker_approved', 'sticker_rejected', 'new_stickers']));
COMMIT;
