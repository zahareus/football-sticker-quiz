-- 012 step A: sticker status and moderation columns, read policy = approved only.
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: ops/UI-UX/stickerhunt-3.0-proto/v3/SPEC.md §3 (012). Victor's decision 2026-11-30:
-- split 012. Step A (this file) changes no behaviour: every existing sticker and every
-- new upload is 'approved', so the new read policy shows exactly what it shows today.
--
-- Step B (with 3.0 submit_sticker + admin approve), NOT here:
--   * ALTER COLUMN status SET DEFAULT 'pending'; approved_at default -> NULL
--   * status filter in SECURITY DEFINER RPCs (get_battle_pair, submit_vote,
--     get_sticker_rank, increment_sticker_views, record_quiz_answer)
--   * club_id nullable + code that handles it; private bucket stickers-pending
--   * read policy exception for owners / the author's own pending rows
--   * change approved_at default to NULL in the SAME step as status default 'pending'
--   * n8n "SH webhook poster" inserts (no status) become pending -> must not post to X before approval
--   * author_id / photo_hash are publicly readable on approved rows: decide (column grants or view)
--   * restrict client writes to status/author_id/approved_at (today authenticated
--     can_upload/can_edit = the owner only, so table-level grants are acceptable)
--
-- No triggers on stickers (checked 2026-11-30), so the backfill UPDATE fires nothing.

BEGIN;
SET LOCAL lock_timeout = '5s';
-- fixed lock order (profiles first, then stickers): no deadlock with code touching both
LOCK TABLE public.profiles IN SHARE ROW EXCLUSIVE MODE;
LOCK TABLE public.stickers IN ACCESS EXCLUSIVE MODE;

ALTER TABLE public.stickers
  ADD COLUMN status        text NOT NULL DEFAULT 'approved'
                           CHECK (status IN ('pending', 'approved', 'rejected')),
  ADD COLUMN approved_at   timestamptz DEFAULT now(),
  ADD COLUMN reject_reason text,
  ADD COLUMN author_id     uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN photo_hash    text;

-- existing stickers were "approved" when they were added
UPDATE public.stickers SET approved_at = COALESCE(created_at, now());

CREATE INDEX stickers_author_id_idx ON public.stickers (author_id);

-- read policy: was USING (true) for everyone
DROP POLICY "Enable read access for all users" ON public.stickers;
CREATE POLICY "Read approved stickers" ON public.stickers
  FOR SELECT USING (status = 'approved');

-- Self-check
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM public.stickers WHERE status <> 'approved')
  OR EXISTS (SELECT 1 FROM public.stickers WHERE approved_at IS NULL)
  OR NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stickers'
                 AND policyname = 'Read approved stickers' AND cmd = 'SELECT')
  OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stickers'
             AND cmd = 'SELECT' AND policyname <> 'Read approved stickers')
  THEN RAISE EXCEPTION '012A: unexpected state - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback:
-- BEGIN;
-- SET LOCAL lock_timeout = '5s';
-- DROP POLICY "Read approved stickers" ON public.stickers;
-- CREATE POLICY "Enable read access for all users" ON public.stickers FOR SELECT USING (true);
-- ALTER TABLE public.stickers DROP COLUMN status, DROP COLUMN approved_at,
--   DROP COLUMN reject_reason, DROP COLUMN author_id, DROP COLUMN photo_hash;
-- COMMIT;
