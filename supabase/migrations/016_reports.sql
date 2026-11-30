-- 016: "Report a mistake" (reports) + RPC report_sticker
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: SPEC.md §3 (016), STRUCTURE.md ("Report a mistake"), DESIGN.md §7b
-- (after sending, the link shows "Reported").
--
-- One report per person per sticker, approved stickers only, max 20 per person per day.
-- Reads: a reporter sees only their own reports (for the "Reported" state); an owner
-- acting as a virtual author sees that author's. The owner's queue and resolving come
-- with the admin RPCs (018). Writes: no client grants; report_sticker() only.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.reports (
  id                bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sticker_id        bigint NOT NULL REFERENCES public.stickers(id) ON DELETE CASCADE,
  user_id           uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  reason            text NOT NULL CHECK (reason IN ('wrong_club', 'wrong_place_or_date', 'not_football',
                                                    'duplicate', 'other')),
  suggested_club_id bigint REFERENCES public.clubs(id) ON DELETE SET NULL,
  comment           text CHECK (char_length(comment) <= 500),
  status            text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
  created_at        timestamptz NOT NULL DEFAULT now(),
  resolved_at       timestamptz,
  UNIQUE (sticker_id, user_id)
);
CREATE INDEX reports_open_idx ON public.reports (created_at) WHERE status = 'open';
CREATE INDEX reports_user_idx ON public.reports (user_id, created_at);

ALTER TABLE public.reports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.reports FROM anon, authenticated;
GRANT SELECT ON public.reports TO authenticated;
CREATE POLICY "Read own reports" ON public.reports FOR SELECT
  USING (user_id = (SELECT auth.uid()) OR public.owner_sees_virtual(user_id));

CREATE FUNCTION public.report_sticker(
  p_sticker_id bigint, p_reason text, p_suggested_club_id bigint DEFAULT NULL,
  p_comment text DEFAULT NULL, p_act_as uuid DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as); v_id bigint;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.stickers WHERE id = p_sticker_id AND status = 'approved') THEN
    RAISE EXCEPTION 'sticker not found' USING ERRCODE = 'P0002';
  END IF;
  IF p_suggested_club_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = p_suggested_club_id) THEN
    RAISE EXCEPTION 'club not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.reports WHERE sticker_id = p_sticker_id AND user_id = v_actor) THEN
    RAISE EXCEPTION 'already reported' USING ERRCODE = '23505';
  END IF;
  -- ponytail: count-then-insert is not serialized; parallel calls can exceed 20 by a few
  IF (SELECT count(*) FROM public.reports
       WHERE user_id = v_actor AND created_at > now() - interval '1 day') >= 20 THEN
    RAISE EXCEPTION 'too many reports today' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.reports (sticker_id, user_id, reason, suggested_club_id, comment)
  VALUES (p_sticker_id, v_actor, p_reason, p_suggested_club_id, nullif(btrim(p_comment), ''))
  ON CONFLICT (sticker_id, user_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'already reported' USING ERRCODE = '23505';
  END IF;
  RETURN v_id;
END $$;
REVOKE ALL ON FUNCTION public.report_sticker(bigint, text, bigint, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.report_sticker(bigint, text, bigint, text, uuid) TO authenticated;

-- Self-check
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.report_sticker(bigint, text, bigint, text, uuid)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.report_sticker(bigint, text, bigint, text, uuid)', 'EXECUTE')
  OR has_table_privilege('anon', 'public.reports', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('authenticated', 'public.reports', 'INSERT,UPDATE,DELETE,TRUNCATE')
  OR NOT has_table_privilege('authenticated', 'public.reports', 'SELECT')
  OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.reports'::regclass)
  OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'reports') <> 1
  THEN RAISE EXCEPTION '016: privileges/RLS not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback (before 3.0 writes reports; after that pg_dump -t reports first):
-- BEGIN;
-- DROP FUNCTION public.report_sticker(bigint, text, bigint, text, uuid);
-- DROP TABLE public.reports;
-- COMMIT;
