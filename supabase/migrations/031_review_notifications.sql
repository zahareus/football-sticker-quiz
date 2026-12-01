-- 031: every sticker that enters the review queue notifies the owners (Victor 01.12: "a notification for each new
-- sticker in review"). One row per owner in notifications, kind 'review_new', target the sticker; the bell links it
-- to /admin.html. Covers every way in (add page, Act as, future member submissions): AFTER INSERT ... WHEN pending.
-- The trigger function is SECURITY DEFINER (it writes notifications for other users) and reads only owners.
-- Rollback: 031_rollback.sql.
BEGIN;
SET LOCAL lock_timeout = '2s';

ALTER TABLE public.notifications DROP CONSTRAINT notifications_kind_check;
ALTER TABLE public.notifications ADD CONSTRAINT notifications_kind_check
  CHECK (kind = ANY (ARRAY['new_follower', 'club_named', 'sticker_approved', 'sticker_rejected', 'new_stickers', 'review_new']));

CREATE OR REPLACE FUNCTION public.notify_review_new()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  INSERT INTO public.notifications (user_id, kind, target_type, target_key)
  SELECT o.user_id, 'review_new', 'sticker', NEW.id::text
    FROM public.owners o
   WHERE EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = o.user_id);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;  -- a notification must never block a submission
END $$;
REVOKE ALL ON FUNCTION public.notify_review_new() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS stickers_review_new ON public.stickers;
CREATE TRIGGER stickers_review_new AFTER INSERT ON public.stickers
  FOR EACH ROW WHEN (NEW.status = 'pending') EXECUTE FUNCTION public.notify_review_new();

-- the one already waiting (4844, 01.12) gets its notification too, so the bell shows it now
INSERT INTO public.notifications (user_id, kind, target_type, target_key)
SELECT o.user_id, 'review_new', 'sticker', s.id::text
  FROM public.stickers s CROSS JOIN public.owners o
 WHERE s.status = 'pending' AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = o.user_id);

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'stickers_review_new') THEN
    RAISE EXCEPTION '031 self-check: trigger missing'; END IF;
END $$;
COMMIT;
