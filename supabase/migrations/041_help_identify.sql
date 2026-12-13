-- 041: "Help identify" (Victor 13.12.2026). The owner can approve a sticker with no club: approve-sticker publishes
-- it to stickers/unknown/, its page asks "Which club is this?" and /identify/ lists it (both exist since 015/v3).
-- When people name the club, the owner gives it the club in /admin.html ("Waiting for a club") through change-club.
-- Rollback: 041_rollback.sql.
BEGIN;

-- 037/040 kept "an approved sticker always has a club"; Help identify is exactly an approved sticker without one.
ALTER TABLE public.stickers DROP CONSTRAINT stickers_club_or_proposal;

CREATE OR REPLACE FUNCTION public.change_sticker_club(p_sticker_id bigint, p_club_id bigint, p_report_id bigint DEFAULT NULL::bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE v_old bigint;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'owners only' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id) THEN
    RAISE EXCEPTION 'club not found' USING ERRCODE = 'P0002';
  END IF;
  -- 041: also a club-less "Help identify" sticker (v_old NULL): the owner gives it the club people named
  SELECT club_id INTO v_old FROM public.stickers
   WHERE id = p_sticker_id AND status = 'approved' FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no approved sticker under this id' USING ERRCODE = 'P0002';
  END IF;
  IF v_old = p_club_id THEN
    RAISE EXCEPTION 'sticker is already in this club' USING ERRCODE = '22023';
  END IF;
  IF p_report_id IS NOT NULL THEN
    UPDATE public.reports SET status = 'resolved', resolved_at = now(), resolved_by = (SELECT auth.uid())
     WHERE id = p_report_id AND sticker_id = p_sticker_id AND status = 'open';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'no open report % on this sticker', p_report_id USING ERRCODE = 'P0002';
    END IF;
  END IF;
  UPDATE public.stickers SET club_id = p_club_id WHERE id = p_sticker_id;
  RETURN v_old;
END $function$;
-- same signature: CREATE OR REPLACE keeps the 022 grants

COMMIT;
