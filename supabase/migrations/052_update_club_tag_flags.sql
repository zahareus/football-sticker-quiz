-- 052: update_club keeps the flags of England, Scotland and Wales (black flag + invisible tag characters).
-- Before: only two-letter flags were recognised, so saving such a club dropped its flag. Rollback: 052_rollback.sql
CREATE OR REPLACE FUNCTION public.update_club(p_club_id bigint, p_name text, p_description text, p_icon_url text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_old text; v_flag text;
        v_name text := btrim(regexp_replace(coalesce(p_name, ''), '[\U0001F1E6-\U0001F1FF\U0001F3F4\U000E0020-\U000E007F]', '', 'g'));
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
  v_flag := substring(v_old from '^([\U0001F1E6-\U0001F1FF]{2}|\U0001F3F4[\U000E0020-\U000E007F]+)');
  UPDATE public.clubs
     SET name = CASE WHEN v_flag IS NULL THEN v_name ELSE v_flag || ' ' || v_name END,
         description = v_desc, icon_url = v_icon
   WHERE id = p_club_id;
END $function$;
