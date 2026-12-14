-- 046: a durable queue for static page work (Victor 14.12.2026: "insure us against lost regenerations").
-- generate-sticker-pages.yml runs in one concurrency group: GitHub keeps one running and ONE pending run, and a
-- newer dispatch cancels the pending one. The ids lived only in the dispatch payload, so a cancelled run lost them
-- (14.12: 11 of 15 runs cancelled in 3 minutes; #5057 left without _web.webp, clubs 1332-1339 without new icons).
-- Now the work itself is a row here, written by triggers in the same transaction as the change; any dispatch only
-- wakes the workflow, which claims every waiting row. A cancelled pending run loses nothing: the next run takes it.
-- Triggers swallow every error: a queue problem must never block an approval or a club edit. The self-check at the
-- end makes sure a broken enqueue is not swallowed in silence.
-- Existing dispatches (approve-sticker, change-club, edit-city, trigger 004 -> n8n, the hourly poller) stay as they are.
-- Rollback: 046_rollback.sql.
BEGIN;

CREATE TABLE public.page_jobs (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind         text NOT NULL CHECK (kind IN ('sticker', 'club', 'club_stickers')),
  ref_id       bigint NOT NULL,
  requested_at timestamptz NOT NULL DEFAULT now(),
  claimed_at   timestamptz,
  claimed_by   text,
  done_at      timestamptz,
  attempts     integer NOT NULL DEFAULT 0,  -- counts only runs where THIS sticker was named as the one that failed
  alerted_at   timestamptz                  -- the stuck alert fires once per job
);
-- one WAITING row per target; a change that arrives while a run holds the row makes a new waiting one
CREATE UNIQUE INDEX page_jobs_waiting ON public.page_jobs (kind, ref_id) WHERE done_at IS NULL AND claimed_at IS NULL;
CREATE INDEX page_jobs_open ON public.page_jobs (requested_at) WHERE done_at IS NULL;

ALTER TABLE public.page_jobs ENABLE ROW LEVEL SECURITY;  -- no policies: only service_role (bypasses RLS)
REVOKE ALL ON public.page_jobs FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.page_jobs TO service_role;

CREATE FUNCTION public.enqueue_page_job(p_kind text, p_ref bigint)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  INSERT INTO public.page_jobs (kind, ref_id) SELECT p_kind, p_ref WHERE p_ref IS NOT NULL
  ON CONFLICT (kind, ref_id) WHERE done_at IS NULL AND claimed_at IS NULL DO NOTHING;
$$;

-- What a run may take: waiting rows, or rows a dead run held for over 30 minutes; a sticker that failed 5 runs is out.
-- page_jobs_waiting() counts with the SAME predicate, so the workflow never chains a run that would claim nothing.
CREATE FUNCTION public.page_jobs_claimable()
RETURNS SETOF public.page_jobs LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT * FROM public.page_jobs j
   WHERE j.done_at IS NULL AND j.attempts < 5
     AND (j.claimed_at IS NULL OR j.claimed_at < now() - interval '30 minutes');
$$;

CREATE FUNCTION public.page_jobs_waiting()
RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT count(*)::integer FROM public.page_jobs_claimable();
$$;

-- Heartbeat for n8n (SH clubs poller, every 10 min): a job waiting over 5 minutes means its wake-up was lost
-- (a run of rebuild-city/sweep/reconcile took the pending slot). Only yes/no leaves the database, so the
-- publishable key may ask; the 5 minutes keep it from racing the normal dispatch.
CREATE FUNCTION public.page_jobs_due()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (SELECT 1 FROM public.page_jobs_claimable() c WHERE c.requested_at < now() - interval '5 minutes');
$$;

-- Caps per run: 40 sticker pages, 20 club pages, 3 "all sticker pages of a club" (those are the slow ones).
-- ponytail: no row locks; runs are serialized by the workflow's concurrency group
CREATE FUNCTION public.claim_page_jobs(p_run text)
RETURNS TABLE(kind text, ref_id bigint) LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  WITH pick AS (
    SELECT q.id FROM (
      SELECT c.id, c.kind, row_number() OVER (PARTITION BY c.kind ORDER BY c.id) AS n
        FROM public.page_jobs_claimable() c
    ) q
    WHERE q.n <= CASE q.kind WHEN 'sticker' THEN 40 WHEN 'club' THEN 20 ELSE 3 END
  ), upd AS (
    UPDATE public.page_jobs j SET claimed_at = now(), claimed_by = p_run
      FROM pick WHERE j.id = pick.id
    RETURNING j.kind, j.ref_id
  )
  SELECT DISTINCT upd.kind, upd.ref_id FROM upd;
$$;

-- The end of a run. p_ok: the pages were committed, so its jobs are done, except the stickers it names as failed.
-- Whatever stays open goes back to the queue; only the named failed stickers lose an attempt, so one bad sticker
-- cannot use up the attempts of the 39 good ones it shared a run with. If a waiting twin already exists (the target
-- changed again meanwhile), the claimed row is closed instead: resetting it would break the one-waiting-row index.
CREATE FUNCTION public.finish_page_jobs(p_run text, p_ok boolean, p_failed bigint[] DEFAULT '{}')
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE v integer;
BEGIN
  IF p_ok THEN
    UPDATE public.page_jobs SET done_at = now()
     WHERE claimed_by = p_run AND done_at IS NULL AND NOT (kind = 'sticker' AND ref_id = ANY (p_failed));
  END IF;
  UPDATE public.page_jobs j SET done_at = now()
   WHERE j.claimed_by = p_run AND j.done_at IS NULL
     AND EXISTS (SELECT 1 FROM public.page_jobs w WHERE w.kind = j.kind AND w.ref_id = j.ref_id
                  AND w.done_at IS NULL AND w.claimed_at IS NULL);
  UPDATE public.page_jobs j SET claimed_at = NULL, claimed_by = NULL,
         attempts = j.attempts + CASE WHEN j.kind = 'sticker' AND j.ref_id = ANY (p_failed) THEN 1 ELSE 0 END
   WHERE j.claimed_by = p_run AND j.done_at IS NULL;
  GET DIAGNOSTICS v = ROW_COUNT;
  RETURN v;  -- rows handed back
END $$;

-- Jobs open over 30 minutes that nobody was told about yet; marks them so the alert fires once.
CREATE FUNCTION public.page_jobs_stuck()
RETURNS TABLE(kind text, ref_id bigint, attempts integer) LANGUAGE sql SECURITY DEFINER SET search_path = '' AS $$
  UPDATE public.page_jobs j SET alerted_at = now()
   WHERE j.done_at IS NULL AND j.alerted_at IS NULL AND j.requested_at < now() - interval '30 minutes'
  RETURNING j.kind, j.ref_id, j.attempts;
$$;

-- stickers: a sticker that becomes approved, or an approved sticker that moves to another club.
-- UPDATE OF + WHEN keep it off the hot paths (votes and views update stickers all the time, 001/003).
CREATE FUNCTION public.page_jobs_from_sticker()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'INSERT' OR OLD.status IS DISTINCT FROM 'approved' THEN
    PERFORM public.enqueue_page_job('sticker', NEW.id);
  ELSIF NEW.club_id IS DISTINCT FROM OLD.club_id THEN
    PERFORM public.enqueue_page_job('sticker', NEW.id);
    PERFORM public.enqueue_page_job('club', OLD.club_id);
    PERFORM public.enqueue_page_job('club', NEW.club_id);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;  -- never block a sticker write
END $$;

CREATE TRIGGER stickers_page_jobs AFTER INSERT OR UPDATE OF status, club_id ON public.stickers
FOR EACH ROW WHEN (NEW.status = 'approved') EXECUTE FUNCTION public.page_jobs_from_sticker();

-- clubs: the fields rendered on club/country pages (same seven as notify_club_changed, 004/025)
CREATE FUNCTION public.page_jobs_from_club()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND row(NEW.name, NEW.country, NEW.city, NEW.media, NEW.web, NEW.icon_url, NEW.description)
     IS NOT DISTINCT FROM row(OLD.name, OLD.country, OLD.city, OLD.media, OLD.web, OLD.icon_url, OLD.description) THEN
    RETURN NULL;
  END IF;
  PERFORM public.enqueue_page_job('club', NEW.id);
  -- name or country is printed on every sticker page of the club
  IF TG_OP = 'UPDATE' AND row(NEW.name, NEW.country) IS DISTINCT FROM row(OLD.name, OLD.country) THEN
    PERFORM public.enqueue_page_job('club_stickers', NEW.id);
  END IF;
  RETURN NULL;
EXCEPTION WHEN OTHERS THEN
  RETURN NULL;  -- never block a club write
END $$;

CREATE TRIGGER clubs_page_jobs AFTER INSERT OR UPDATE OF name, country, city, media, web, icon_url, description
ON public.clubs FOR EACH ROW EXECUTE FUNCTION public.page_jobs_from_club();

REVOKE ALL ON FUNCTION public.enqueue_page_job(text, bigint), public.page_jobs_claimable(), public.page_jobs_waiting(),
  public.claim_page_jobs(text), public.finish_page_jobs(text, boolean, bigint[]),
  public.page_jobs_stuck(), public.page_jobs_due(), public.page_jobs_from_sticker(), public.page_jobs_from_club()
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.page_jobs_due() TO anon, service_role;
GRANT EXECUTE ON FUNCTION public.page_jobs_waiting(), public.claim_page_jobs(text),
  public.finish_page_jobs(text, boolean, bigint[]), public.page_jobs_stuck() TO service_role;

-- Self-check: the triggers swallow errors, so prove here that a change really lands in the queue.
-- The writes run in a sub-block that is always rolled back: nothing stays in clubs, stickers or page_jobs
-- (trigger 004's pg_net request is a row in net.http_request_queue, rolled back with them).
DO $$
DECLARE v_club bigint; v_sticker bigint; n_club int; n_sticker int; v_msg text;
BEGIN
  ASSERT NOT has_function_privilege('anon', 'public.claim_page_jobs(text)', 'EXECUTE'), 'anon can claim';
  ASSERT NOT has_function_privilege('authenticated', 'public.enqueue_page_job(text, bigint)', 'EXECUTE'), 'members can enqueue';
  ASSERT NOT has_table_privilege('anon', 'public.page_jobs', 'SELECT'), 'anon can read page_jobs';
  SELECT min(id) INTO v_club FROM public.clubs;
  SELECT s.id INTO v_sticker FROM public.stickers s
   WHERE s.status = 'approved' AND s.club_id IS NOT NULL AND s.club_id <> v_club ORDER BY s.id LIMIT 1;
  BEGIN
    UPDATE public.clubs SET description = coalesce(description, '') || ' ' WHERE id = v_club;
    UPDATE public.stickers SET club_id = v_club WHERE id = v_sticker;
    SELECT count(*) INTO n_club FROM public.page_jobs WHERE kind = 'club' AND ref_id = v_club;
    SELECT count(*) INTO n_sticker FROM public.page_jobs WHERE kind = 'sticker' AND ref_id = v_sticker;
    RAISE EXCEPTION 'selftest club=% sticker=%', n_club, n_sticker;
  EXCEPTION WHEN raise_exception THEN
    v_msg := SQLERRM;
  END;
  IF v_msg IS DISTINCT FROM 'selftest club=1 sticker=1' THEN
    RAISE EXCEPTION '046 self-check failed: %', v_msg;
  END IF;
  ASSERT NOT EXISTS (SELECT 1 FROM public.page_jobs), 'self-check rows were not rolled back';
END $$;

COMMIT;
