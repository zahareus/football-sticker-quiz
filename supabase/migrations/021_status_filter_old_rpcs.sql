-- 021: old SECURITY DEFINER RPCs + view clubs_with_stickers see approved stickers only (012 step B, item 2)
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- These five functions run as their owner, so the 012A read policy (approved only) does
-- not apply inside them. Today every sticker is approved, so this changes nothing; it must
-- be in place BEFORE any sticker can be 'pending' (opening step / default pending).
--
-- How: the live text of each function (pg_get_functiondef) gets exact, counted string
-- replacements, then is re-created with CREATE OR REPLACE (keeps owner and grants).
-- Each replacement must change the text the expected number of times, otherwise the
-- whole migration rolls back. Logic, search_path and signatures are left as they are
-- (unqualified `stickers` and no search_path in four of them are pre-existing; 019
-- revokes/drops the battle/rating RPCs with their pages in v3).
--
--   get_battle_pair          'active = true'               -> + AND status = 'approved'  (12x)
--   get_sticker_rank         'active = true'               -> same                       (2x)
--                            'WHERE id = p_sticker_id;'    -> + AND status = 'approved'  (1x)
--   submit_vote              'WHERE id = p_sticker_a_id FOR UPDATE' / _b_ -> + status    (1x each)
--   increment_sticker_views  'WHERE s.id = increments.sticker_id;' -> + s.status        (1x)
--   record_quiz_answer       'WHERE id = p_sticker_id;'    -> + status                   (1x)

BEGIN;
SET LOCAL lock_timeout = '5s';

DO $$
DECLARE
  -- function, search, replacement, expected count
  r record;
  v_def text; v_new text; v_n int;
BEGIN
  FOR r IN SELECT * FROM (VALUES
    (1, 'public.get_battle_pair(text)', 'active = true', 'active = true AND status = ''approved''', 12),
    (2, 'public.get_sticker_rank(integer)', 'active = true', 'active = true AND status = ''approved''', 2),
    (3, 'public.get_sticker_rank(integer)', 'WHERE id = p_sticker_id;', 'WHERE id = p_sticker_id AND status = ''approved'';', 1),
    (4, 'public.submit_vote(text, integer, integer, integer)', 'WHERE id = p_sticker_a_id FOR UPDATE', 'WHERE id = p_sticker_a_id AND status = ''approved'' FOR UPDATE', 1),
    (5, 'public.submit_vote(text, integer, integer, integer)', 'WHERE id = p_sticker_b_id FOR UPDATE', 'WHERE id = p_sticker_b_id AND status = ''approved'' FOR UPDATE', 1),
    (6, 'public.increment_sticker_views(integer[])', 'WHERE s.id = increments.sticker_id;', 'WHERE s.id = increments.sticker_id AND s.status = ''approved'';', 1),
    (7, 'public.record_quiz_answer(integer, boolean)', 'WHERE id = p_sticker_id;', 'WHERE id = p_sticker_id AND status = ''approved'';', 1)
  ) AS t(ord, fn, search, repl, expected) ORDER BY ord
  LOOP
    v_def := pg_get_functiondef(r.fn::regprocedure);
    IF position('status = ''approved''' IN v_def) > 0 AND r.search = 'active = true' THEN
      RAISE EXCEPTION '021: % already filtered - rolled back', r.fn;
    END IF;
    v_n := (length(v_def) - length(replace(v_def, r.search, ''))) / length(r.search);
    IF v_n <> r.expected THEN
      RAISE EXCEPTION '021: % has % x "%", expected % - rolled back', r.fn, v_n, r.search, r.expected;
    END IF;
    v_new := replace(v_def, r.search, r.repl);
    EXECUTE v_new;
  END LOOP;
END $$;

-- The only view over stickers (found by a live audit 2026-11-30) runs as its owner and
-- would list pending sticker ids to anon. As invoker, the approved-only policy applies;
-- today's output is unchanged (all stickers approved). Not used in the repo.
ALTER VIEW public.clubs_with_stickers SET (security_invoker = true);

-- Self-check: the filter is in every function, grants unchanged
DO $$ BEGIN
  IF (SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
       WHERE n.nspname = 'public'
         AND p.proname IN ('get_battle_pair', 'get_sticker_rank', 'submit_vote',
                           'increment_sticker_views', 'record_quiz_answer')
         AND pg_get_functiondef(p.oid) LIKE '%status = ''approved''%') <> 5
  OR NOT has_function_privilege('anon', 'public.increment_sticker_views(integer[])', 'EXECUTE')
  OR NOT has_function_privilege('anon', 'public.get_battle_pair(text)', 'EXECUTE')
  OR NOT EXISTS (SELECT 1 FROM pg_class WHERE oid = 'public.clubs_with_stickers'::regclass
                 AND 'security_invoker=true' = ANY (reloptions))
  THEN RAISE EXCEPTION '021: state not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback: run supabase/snapshots/021_pre_functions.sql (exact pre-021 bodies, CREATE OR
-- REPLACE keeps owner and grants) and ALTER VIEW public.clubs_with_stickers RESET (security_invoker).
-- Only after reverting anything that relies on pending stickers.
