-- 015: "Help identify" (guesses) + RPC guess / confirm_guess
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: SPEC.md §3 (015), §5 ("Help identify"); STRUCTURE.md (owner can hide a guess).
--
-- A guess names a club for an approved sticker that has no club yet (club_id IS NULL;
-- none exist until the v3 templates accept "club unknown", so this table stays empty
-- until then). One guess per person per sticker; guessing again replaces it. Several
-- people naming the same club (same club_id, or the same new name ignoring case and
-- spaces) = votes. The sticker's author confirms one club; it cannot be a club only the
-- author named. Confirmed guesses go to the owner's queue (018 approve_club_guess sets
-- stickers.club_id and gives karma to the first guesser).
-- Reads: everyone sees non-hidden guesses on approved stickers. Writes: RPCs only.
-- Not here: notifications "your sticker got a guess" (017 sources come with 018),
-- owner hiding a guess (018), 14-day auto-confirm (pg_cron, later).
-- 🔴 Step B blocker: confirm_guess trusts stickers.author_id, and authenticated can still
-- write stickers directly (012A). Close client writes to stickers BEFORE club_id becomes nullable.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.guesses (
  sticker_id    bigint NOT NULL REFERENCES public.stickers(id) ON DELETE CASCADE,
  user_id       uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  -- RESTRICT: a club merge must first move guesses (UPDATE guesses SET club_id = <target>),
  -- otherwise votes and confirmations would vanish silently
  club_id       bigint REFERENCES public.clubs(id) ON DELETE RESTRICT,
  new_club_name text CHECK (char_length(new_club_name) BETWEEN 2 AND 80),
  name_key      text GENERATED ALWAYS AS
                  (CASE WHEN club_id IS NOT NULL THEN 'c' || club_id::text
                        ELSE 'n' || lower(regexp_replace(btrim(new_club_name), '\s+', ' ', 'g')) END) STORED,
  hidden        boolean NOT NULL DEFAULT false,
  confirmed_at  timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (sticker_id, user_id),
  CHECK ((club_id IS NULL) <> (new_club_name IS NULL))
);
CREATE INDEX guesses_sticker_key_idx ON public.guesses (sticker_id, name_key);
CREATE INDEX guesses_user_idx ON public.guesses (user_id, created_at);
CREATE INDEX guesses_confirmed_idx ON public.guesses (confirmed_at) WHERE confirmed_at IS NOT NULL;

ALTER TABLE public.guesses ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.guesses FROM anon, authenticated;
GRANT SELECT ON public.guesses TO anon, authenticated;
CREATE POLICY "Read visible guesses" ON public.guesses FOR SELECT
  USING (NOT hidden AND EXISTS (SELECT 1 FROM public.stickers s
                                WHERE s.id = sticker_id AND s.status = 'approved'));

-- guess: name a club (existing p_club_id OR p_new_club_name). Returns the name_key.
CREATE FUNCTION public.guess(
  p_sticker_id bigint, p_club_id bigint DEFAULT NULL, p_new_club_name text DEFAULT NULL,
  p_act_as uuid DEFAULT NULL)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as);
        v_name text := nullif(btrim(p_new_club_name), '');
        v_key text;
BEGIN
  PERFORM pg_advisory_xact_lock(p_sticker_id);  -- serializes with confirm_guess on this sticker
  IF (p_club_id IS NULL) = (v_name IS NULL) THEN
    RAISE EXCEPTION 'give a club or a new club name' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stickers
                  WHERE id = p_sticker_id AND status = 'approved' AND club_id IS NULL) THEN
    RAISE EXCEPTION 'sticker not found or already identified' USING ERRCODE = 'P0002';
  END IF;
  IF p_club_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.clubs WHERE id = p_club_id) THEN
    RAISE EXCEPTION 'club not found' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.guesses WHERE sticker_id = p_sticker_id AND confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'already confirmed' USING ERRCODE = '55000';
  END IF;
  -- ponytail: count-then-insert is not serialized; parallel calls can exceed 50 by a few
  IF (SELECT count(*) FROM public.guesses
       WHERE user_id = v_actor AND created_at > now() - interval '1 day') >= 50 THEN
    RAISE EXCEPTION 'too many guesses today' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.guesses (sticker_id, user_id, club_id, new_club_name)
  VALUES (p_sticker_id, v_actor, p_club_id, v_name)
  ON CONFLICT (sticker_id, user_id) DO UPDATE
    SET club_id = EXCLUDED.club_id, new_club_name = EXCLUDED.new_club_name,
        -- same club again keeps the original time (karma goes to the first guesser, 018)
        created_at = CASE WHEN public.guesses.name_key =
                              (CASE WHEN EXCLUDED.club_id IS NOT NULL THEN 'c' || EXCLUDED.club_id::text
                                    ELSE 'n' || lower(regexp_replace(btrim(EXCLUDED.new_club_name), '\s+', ' ', 'g')) END)
                          THEN public.guesses.created_at ELSE now() END
    WHERE public.guesses.hidden = false AND public.guesses.confirmed_at IS NULL
  RETURNING name_key INTO v_key;
  IF v_key IS NULL THEN  -- the actor's earlier guess was hidden by the owner
    RAISE EXCEPTION 'guess not allowed' USING ERRCODE = '42501';
  END IF;
  RETURN v_key;
END $$;
REVOKE ALL ON FUNCTION public.guess(bigint, bigint, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.guess(bigint, bigint, text, uuid) TO authenticated;

-- confirm_guess: the sticker's author picks one named club (by name_key from guesses).
CREATE FUNCTION public.confirm_guess(p_sticker_id bigint, p_name_key text, p_act_as uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as); v_n integer;
BEGIN
  PERFORM pg_advisory_xact_lock(p_sticker_id);  -- two confirms cannot both pass the checks
  IF NOT EXISTS (SELECT 1 FROM public.stickers
                  WHERE id = p_sticker_id AND status = 'approved' AND club_id IS NULL
                    AND author_id = v_actor) THEN
    RAISE EXCEPTION 'not your sticker or already identified' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.guesses WHERE sticker_id = p_sticker_id AND confirmed_at IS NOT NULL) THEN
    RAISE EXCEPTION 'already confirmed' USING ERRCODE = '55000';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.guesses
                  WHERE sticker_id = p_sticker_id AND name_key = p_name_key
                    AND NOT hidden AND user_id <> v_actor) THEN
    RAISE EXCEPTION 'nobody else named this club' USING ERRCODE = 'P0002';
  END IF;
  UPDATE public.guesses SET confirmed_at = now()
   WHERE sticker_id = p_sticker_id AND name_key = p_name_key AND NOT hidden;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;
REVOKE ALL ON FUNCTION public.confirm_guess(bigint, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.confirm_guess(bigint, text, uuid) TO authenticated;

-- Self-check
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.guess(bigint, bigint, text, uuid)', 'EXECUTE')
  OR has_function_privilege('anon', 'public.confirm_guess(bigint, text, uuid)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.guess(bigint, bigint, text, uuid)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.confirm_guess(bigint, text, uuid)', 'EXECUTE')
  OR has_table_privilege('anon', 'public.guesses', 'INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('authenticated', 'public.guesses', 'INSERT,UPDATE,DELETE,TRUNCATE')
  OR NOT has_table_privilege('anon', 'public.guesses', 'SELECT')
  OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.guesses'::regclass)
  OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'guesses') <> 1
  THEN RAISE EXCEPTION '015: privileges/RLS not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback (table is empty until v3 accepts "club unknown"; after that pg_dump -t guesses first):
-- BEGIN;
-- DROP FUNCTION public.confirm_guess(bigint, text, uuid);
-- DROP FUNCTION public.guess(bigint, bigint, text, uuid);
-- DROP TABLE public.guesses;
-- COMMIT;
