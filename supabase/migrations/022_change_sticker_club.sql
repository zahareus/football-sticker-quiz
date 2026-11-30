-- 022: change_sticker_club - owner moves an approved sticker to another club (from a report)
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: SPEC.md §5 "Адмінка" (reports: change club / dismiss), 018 header.
-- Database part only. Pages: the caller (v3 admin page) then sends
--   { sticker_ids: [id], club_ids: [old_club_id, new_club_id] }
-- to the existing supabase-functions-new-trigger-regeneration function; the
-- generate-sticker-pages workflow regenerates the sticker page and both club and country
-- pages from that payload. No new Edge Function is needed for that.
-- The image file stays where it is (club_<old>/...): the storage path is not shown anywhere
-- and moving it would break the cached URL.
--
-- If p_report_id is given, that open report on this sticker is closed as 'resolved' in the
-- same transaction. Returns the old club id (for the regeneration payload).
--
-- 🔴 Requirement for the v3 admin (premortem 30.11): do NOT leave regeneration to the browser.
-- Wrap this in a server-side call (Edge Function, as approve-sticker) that runs the RPC and
-- then dispatches, and reports a failed dispatch; otherwise a closed tab leaves the DB on the
-- new club and the site on the old one with nothing to notice it.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.change_sticker_club(p_sticker_id bigint, p_club_id bigint, p_report_id bigint DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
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
END $$;
REVOKE ALL ON FUNCTION public.change_sticker_club(bigint, bigint, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.change_sticker_club(bigint, bigint, bigint) TO authenticated;

-- Self-check
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.change_sticker_club(bigint, bigint, bigint)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.change_sticker_club(bigint, bigint, bigint)', 'EXECUTE')
  THEN RAISE EXCEPTION '022: privileges not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback (no callers until the v3 admin page):
-- DROP FUNCTION public.change_sticker_club(bigint, bigint, bigint);
