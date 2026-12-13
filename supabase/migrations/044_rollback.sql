-- Rollback 044: the bell for every pending sticker again (031), no Telegram. The Vault secret stays; drop it by hand
-- (DELETE FROM vault.secrets WHERE name = 'tg_ksu_bot_token') if no longer wanted.
BEGIN;

CREATE OR REPLACE FUNCTION public.notify_review_new()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  INSERT INTO public.notifications (user_id, kind, target_type, target_key)
  SELECT o.user_id, 'review_new', 'sticker', NEW.id::text
    FROM public.owners o
   WHERE EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = o.user_id);
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;  -- a notification must never block a submission
END $function$;

COMMIT;
