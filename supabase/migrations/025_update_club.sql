-- 025: the owner edits a club's name, description and icon on its page (SPEC §5 "Адмінка": Automatic collections)
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Countries and cities: not here, their v3 pages do not show description/icon yet (nothing to edit for).
--   * update_club(p_club_id, p_name, p_description, p_icon_url), owners only.
--     Name: typed WITHOUT the flag; the club's existing flag is put back in front (Iron rule 3: clubs.name always
--     keeps its flag). 2-80 characters, no < > " control or invisible/bidi characters.
--     Description: NULL clears it (the page then falls back to Wikipedia); up to 600 characters, no control
--     characters except line breaks, no < >.
--     Icon: NULL or a file in our public bucket under stickers/icons/ (013 rule: icons only from our Storage).
--   * clubs_changed_webhook (004) also fires on icon_url / description (011 decision, deferred until v3 templates
--     show them: they do now). The n8n poller's WATCHED list (qESondLX2tc7dMmH) is a separate change.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.update_club(p_club_id bigint, p_name text, p_description text, p_icon_url text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_old text; v_flag text;
        v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[\U0001F1E6-\U0001F1FF]', '', 'g'));
        v_desc text := nullif(btrim(p_description), '');
        v_icon text := nullif(btrim(p_icon_url), '');
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'owners only' USING ERRCODE = '42501'; END IF;
  SELECT name INTO v_old FROM public.clubs WHERE id = p_club_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'club not found' USING ERRCODE = 'P0002'; END IF;
  IF char_length(v_name) NOT BETWEEN 2 AND 80
     OR v_name ~ '[<>"[:cntrl:]​-‏‪-‮⁠-⁩﻿]' THEN
    RAISE EXCEPTION 'name: 2-80 characters' USING ERRCODE = '22023';
  END IF;
  IF v_desc IS NOT NULL AND (char_length(v_desc) > 600 OR v_desc ~ '[<>​-‏‪-‮⁠-⁩﻿]'
                             OR regexp_replace(v_desc, '[\n\r]', '', 'g') ~ '[[:cntrl:]]') THEN
    RAISE EXCEPTION 'description: up to 600 characters, plain text' USING ERRCODE = '22023';
  END IF;
  IF v_icon IS NOT NULL
     AND v_icon !~ '^https://rbmeslzlbsolkxnvesqb\.supabase\.co/storage/v1/object/public/stickers/icons/[A-Za-z0-9_.-]{1,100}$' THEN
    RAISE EXCEPTION 'icon must be a file in stickers/icons/' USING ERRCODE = '22023';
  END IF;
  v_flag := substring(v_old from '^([\U0001F1E6-\U0001F1FF]{2})');
  UPDATE public.clubs
     SET name = CASE WHEN v_flag IS NULL THEN v_name ELSE v_flag || ' ' || v_name END,
         description = v_desc, icon_url = v_icon
   WHERE id = p_club_id;
END $$;
REVOKE ALL ON FUNCTION public.update_club(bigint, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_club(bigint, text, text, text) TO authenticated;

-- 004 + icon_url, description (everything else as it was)
CREATE OR REPLACE FUNCTION public.notify_club_changed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Watched fields = everything rendered on club/country pages.
  -- Keep in sync with the poller's WATCHED list (n8n qESondLX2tc7dMmH).
  if tg_op = 'UPDATE' and (
    row(new.name, new.country, new.city, new.media, new.web, new.icon_url, new.description)
    is not distinct from
    row(old.name, old.country, old.city, old.media, old.web, old.icon_url, old.description)
  ) then
    return new;
  end if;

  begin
    perform net.http_post(
      url := 'https://n8n.ontext.info/webhook/c5012bfa-a281-4c0e-ba46-7c48cab5a2aa',
      body := jsonb_build_object('club_id', new.id, 'op', tg_op),
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  exception when others then
    null; -- never block a write to clubs because of notification plumbing
  end;

  return new;
end $function$;

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.update_club(bigint, text, text, text)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.update_club(bigint, text, text, text)', 'EXECUTE')
  OR position('new.icon_url' in pg_get_functiondef('public.notify_club_changed'::regproc)) = 0
  THEN RAISE EXCEPTION '025: state not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback:
-- BEGIN; DROP FUNCTION public.update_club(bigint, text, text, text);
-- then re-run notify_club_changed from above with row(new.name, new.country, new.city, new.media, new.web) / old.… ; COMMIT;
