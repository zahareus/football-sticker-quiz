-- 044: a sticker someone else submits pings Victor in Telegram (@ksu_bot, chat 292048), Victor 13.12.2026:
-- "notifications for new stickers in review, but only for stickers not added by me". Both channels follow that
-- rule: the site bell (031, kind 'review_new') and the new Telegram message skip stickers whose author is an owner
-- or a virtual author (the owner adds those through "Add as").
-- The bot token lives in Vault as 'tg_ksu_bot_token' (put there by hand, never in this file); no token = no message.
-- pg_net sends after the commit; any failure is swallowed, a notification must never block a submission.
-- Rollback: 044_rollback.sql.
BEGIN;

CREATE OR REPLACE FUNCTION public.notify_review_new()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_token text; v_who text;
BEGIN
  IF EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = NEW.author_id)
     OR EXISTS (SELECT 1 FROM public.virtual_authors va WHERE va.user_id = NEW.author_id) THEN
    RETURN NULL;  -- 044: Victor's own uploads (himself or "Add as") notify nobody
  END IF;
  INSERT INTO public.notifications (user_id, kind, target_type, target_key)
  SELECT o.user_id, 'review_new', 'sticker', NEW.id::text
    FROM public.owners o
   WHERE EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = o.user_id);
  BEGIN
    SELECT ds.decrypted_secret INTO v_token FROM vault.decrypted_secrets ds WHERE ds.name = 'tg_ksu_bot_token';
    IF v_token IS NOT NULL THEN
      SELECT p.display_name INTO v_who FROM public.profiles p WHERE p.id = NEW.author_id;
      PERFORM net.http_post(
        url := 'https://api.telegram.org/bot' || v_token || '/sendMessage',
        body := jsonb_build_object('chat_id', 292048, 'disable_web_page_preview', true,
                  'text', 'StickerHunt: new sticker #' || NEW.id || ' for review from '
                          -- plain text, no parse_mode; control chars out (no fake lines), 64 chars (Telegram caps text)
                          || coalesce(nullif(btrim(left(regexp_replace(v_who, '[[:cntrl:]]', ' ', 'g'), 64)), ''), 'a member')
                          || E'\nhttps://stickerhunt.club/admin.html'),
        headers := '{"Content-Type": "application/json"}'::jsonb);
    END IF;
  EXCEPTION WHEN OTHERS THEN NULL;
  END;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;  -- a notification must never block a submission
END $$;

COMMIT;
