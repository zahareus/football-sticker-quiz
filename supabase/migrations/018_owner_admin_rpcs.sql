-- 018: owner admin RPCs (database part); owners read the queue through RPCs, not policies
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: SPEC.md §3 (018), §5 "Адмінка"; Victor 2026-11-30: pages come after v3 styles, so
-- these have no UI yet. Only actions that change database state and need NO page
-- regeneration are here. Not here, on purpose:
--   * approve a sticker  -> Edge Function (move file -> GET 200 -> image_url -> approved ->
--     one batched dispatch), next step of the package
--   * change a sticker's club from a report -> same Edge Function (sticker + 2 club pages
--     must be regenerated)
--   * approve_club_guess -> with v3 (stickers.club_id is NOT NULL until then)
--   * update_auto_collection (icon/description of club/country/city) -> with the v3
--     templates, together with trigger 004 / poller (011 decision)
--
-- No "owners read all" RLS policies (premortem 30.11): permissive policies OR together, and
-- no client query on the old site filters by status, so a logged-in owner would see pending
-- and rejected stickers in the quiz, map and catalogue. The queue is read through
-- admin_queue() / admin_reports() / admin_guesses() instead. Same rule for the opening step:
-- an author reads their own pending stickers through an RPC, never a SELECT policy.
--
-- Contract for the approve Edge Function (next step): UPDATE ... SET status = 'approved'
-- WHERE id = $1 AND status = 'pending' RETURNING id; 0 rows (rejected meanwhile) -> delete
-- the copied file, no dispatch. Set reviewed_at / reviewed_by there too.
--
-- is_owner(): SECURITY DEFINER because authenticated cannot read public.owners. It only
-- answers "am I an owner", so exposing it to authenticated leaks nothing.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE FUNCTION public.is_owner()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.owners WHERE user_id = (SELECT auth.uid())) $$;
REVOKE ALL ON FUNCTION public.is_owner() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_owner() TO authenticated;

-- Who reviewed what and when (30-day cleanup of rejected files counts from reviewed_at).
-- Nullable, no default: metadata-only ALTER, no table rewrite.
ALTER TABLE public.stickers ADD COLUMN reviewed_at timestamptz,
                            ADD COLUMN reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;
ALTER TABLE public.reports  ADD COLUMN resolved_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL;

-- The owner's queue: pending stickers, oldest first.
CREATE FUNCTION public.admin_queue()
RETURNS SETOF public.stickers
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'owners only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.stickers WHERE status = 'pending' ORDER BY id;
END $$;
REVOKE ALL ON FUNCTION public.admin_queue() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_queue() TO authenticated;

-- Open reports, oldest first.
CREATE FUNCTION public.admin_reports()
RETURNS SETOF public.reports
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'owners only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.reports WHERE status = 'open' ORDER BY created_at;
END $$;
REVOKE ALL ON FUNCTION public.admin_reports() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_reports() TO authenticated;

-- All guesses on one sticker, hidden ones included (to hide or show them).
CREATE FUNCTION public.admin_guesses(p_sticker_id bigint)
RETURNS SETOF public.guesses
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'owners only' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.guesses WHERE sticker_id = p_sticker_id ORDER BY created_at;
END $$;
REVOKE ALL ON FUNCTION public.admin_guesses(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.admin_guesses(bigint) TO authenticated;

-- reject_sticker: a pending sticker -> rejected with a reason; the author is notified.
CREATE FUNCTION public.reject_sticker(p_sticker_id bigint, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_author uuid; v_reason text := nullif(btrim(p_reason), '');
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'owners only' USING ERRCODE = '42501';
  END IF;
  IF v_reason IS NULL OR char_length(v_reason) > 300 THEN
    RAISE EXCEPTION 'reason must be 1-300 characters' USING ERRCODE = '22023';
  END IF;
  UPDATE public.stickers SET status = 'rejected', reject_reason = v_reason, approved_at = NULL,
                             reviewed_at = now(), reviewed_by = (SELECT auth.uid())
   WHERE id = p_sticker_id AND status = 'pending'
  RETURNING author_id INTO v_author;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no pending sticker with this id' USING ERRCODE = 'P0002';
  END IF;
  IF v_author IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, kind, target_type, target_key)
    VALUES (v_author, 'sticker_rejected', 'sticker', p_sticker_id::text);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.reject_sticker(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reject_sticker(bigint, text) TO authenticated;

-- resolve_report: close an open report ('resolved' = acted on, 'dismissed' = no change).
-- A club change that a report asks for goes through the approve Edge Function (regeneration).
CREATE FUNCTION public.resolve_report(p_report_id bigint, p_status text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'owners only' USING ERRCODE = '42501';
  END IF;
  IF p_status IS NULL OR p_status NOT IN ('resolved', 'dismissed') THEN
    RAISE EXCEPTION 'status must be resolved or dismissed' USING ERRCODE = '22023';
  END IF;
  UPDATE public.reports SET status = p_status, resolved_at = now(), resolved_by = (SELECT auth.uid())
   WHERE id = p_report_id AND status = 'open';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'no open report with this id' USING ERRCODE = 'P0002';
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.resolve_report(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.resolve_report(bigint, text) TO authenticated;

-- hide_guess: hide or show one person's guess. Hiding clears any confirmation on a sticker
-- that still has no club, so the author confirms again from what is still visible (015
-- premortem); once a club is assigned the confirmation stays as history.
CREATE FUNCTION public.hide_guess(p_sticker_id bigint, p_user_id uuid, p_hidden boolean DEFAULT true)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'owners only' USING ERRCODE = '42501';
  END IF;
  PERFORM pg_advisory_xact_lock(p_sticker_id);  -- same lock as guess / confirm_guess
  UPDATE public.guesses SET hidden = coalesce(p_hidden, true)
   WHERE sticker_id = p_sticker_id AND user_id = p_user_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'guess not found' USING ERRCODE = 'P0002';
  END IF;
  IF coalesce(p_hidden, true) THEN
    UPDATE public.guesses SET confirmed_at = NULL
     WHERE sticker_id = p_sticker_id AND confirmed_at IS NOT NULL
       AND EXISTS (SELECT 1 FROM public.stickers WHERE id = p_sticker_id AND club_id IS NULL);
  END IF;
END $$;
REVOKE ALL ON FUNCTION public.hide_guess(bigint, uuid, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.hide_guess(bigint, uuid, boolean) TO authenticated;

-- Self-check
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.is_owner()', 'EXECUTE')
  OR has_function_privilege('anon', 'public.reject_sticker(bigint, text)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.resolve_report(bigint, text)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.hide_guess(bigint, uuid, boolean)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.reject_sticker(bigint, text)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.admin_queue()', 'EXECUTE')
  OR has_function_privilege('anon', 'public.admin_reports()', 'EXECUTE')
  OR has_function_privilege('anon', 'public.admin_guesses(bigint)', 'EXECUTE')
  OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stickers'
       AND cmd = 'SELECT') <> 1
  OR EXISTS (SELECT 1 FROM public.stickers WHERE status <> 'approved')
  THEN RAISE EXCEPTION '018: state not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback (nothing calls these until the v3 admin pages):
-- BEGIN;
-- DROP FUNCTION public.hide_guess(bigint, uuid, boolean);
-- DROP FUNCTION public.resolve_report(bigint, text);
-- DROP FUNCTION public.reject_sticker(bigint, text);
-- DROP FUNCTION public.admin_guesses(bigint);
-- DROP FUNCTION public.admin_reports();
-- DROP FUNCTION public.admin_queue();
-- ALTER TABLE public.reports DROP COLUMN resolved_by;
-- ALTER TABLE public.stickers DROP COLUMN reviewed_by, DROP COLUMN reviewed_at;
-- DROP FUNCTION public.is_owner();
-- COMMIT;
