-- 045: the site bell rings for every sticker in review again (as 031), Victor's own and virtual authors' too;
-- Telegram (044) stays for stickers other people submit (Victor 14.12.2026: "on the site the bell for all, in
-- Telegram only others'"). Also gives the bell to stickers still pending that 044 left without one.
-- Rollback: 044_review_telegram.sql (the 044 function).
BEGIN;

CREATE OR REPLACE FUNCTION public.notify_review_new()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_token text; v_who text;
BEGIN
  INSERT INTO public.notifications (user_id, kind, target_type, target_key)
  SELECT o.user_id, 'review_new', 'sticker', NEW.id::text
    FROM public.owners o
   WHERE EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = o.user_id);
  IF EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = NEW.author_id)
     OR EXISTS (SELECT 1 FROM public.virtual_authors va WHERE va.user_id = NEW.author_id) THEN
    RETURN NULL;  -- 045: Victor's own uploads (himself or "Add as") ring the bell, but no Telegram
  END IF;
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

INSERT INTO public.notifications (user_id, kind, target_type, target_key)
SELECT o.user_id, 'review_new', 'sticker', s.id::text
  FROM public.stickers s CROSS JOIN public.owners o
 WHERE s.status = 'pending' AND s.created_at > '2026-12-13 22:40+00'  -- 044 went live ~22:45 UTC
   AND EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = o.user_id)
   AND NOT EXISTS (SELECT 1 FROM public.notifications n
                    WHERE n.kind = 'review_new' AND n.user_id = o.user_id AND n.target_key = s.id::text);

COMMIT;
