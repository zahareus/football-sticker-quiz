-- Rollback 041. Fails while an approved sticker has no club:
-- SELECT id FROM public.stickers WHERE status = 'approved' AND club_id IS NULL;  -- give them clubs first
BEGIN;
ALTER TABLE public.stickers ADD CONSTRAINT stickers_club_or_proposal CHECK (club_id IS NOT NULL OR status <> 'approved');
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
  SELECT club_id INTO v_old FROM public.stickers
   WHERE id = p_sticker_id AND status = 'approved' AND club_id IS NOT NULL FOR UPDATE;
  IF NOT FOUND THEN  -- a club-less sticker gets its club through guesses (karma), not here
    RAISE EXCEPTION 'no approved sticker with a club under this id' USING ERRCODE = 'P0002';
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
COMMIT;
