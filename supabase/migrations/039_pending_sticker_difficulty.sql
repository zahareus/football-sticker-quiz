-- 039: the owner sets a waiting sticker's difficulty (1, 2, 3) in the review queue, before Approve (Victor 13.12.2026:
-- difficulty is set only by the admin at moderation and is never shown to members; it feeds the quizzes).
-- Why an RPC and not a client UPDATE: "Read approved stickers" is the only SELECT policy, so a pending row is invisible
-- to the client and an UPDATE ... WHERE id = x matches 0 rows. No new read policy: the queue stays behind admin_queue().
-- Rollback: 039_rollback.sql.

CREATE OR REPLACE FUNCTION public.set_pending_sticker_difficulty(p_sticker_id bigint, p_difficulty smallint)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'owners only' USING ERRCODE = '42501';
  END IF;
  IF p_difficulty IS NULL OR p_difficulty NOT BETWEEN 1 AND 3 THEN
    RAISE EXCEPTION 'difficulty is 1, 2 or 3' USING ERRCODE = '22023';
  END IF;
  UPDATE public.stickers SET difficulty = p_difficulty WHERE id = p_sticker_id AND status = 'pending';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'sticker is not pending' USING ERRCODE = 'P0002';
  END IF;
END $function$;

REVOKE ALL ON FUNCTION public.set_pending_sticker_difficulty(bigint, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_pending_sticker_difficulty(bigint, smallint) TO authenticated, service_role;

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.set_pending_sticker_difficulty(bigint,smallint)', 'EXECUTE') THEN
    RAISE EXCEPTION '039 self-check: anon can execute set_pending_sticker_difficulty'; END IF;
END $$;
