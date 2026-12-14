-- Rollback 046: drop the page queue. Revert the generate-sticker-pages.yml commit FIRST so runs stop calling the RPCs.
-- Open jobs die with the table: list them first and regenerate by hand
--   SELECT kind, string_agg(ref_id::text, ',') FROM public.page_jobs WHERE done_at IS NULL GROUP BY kind;
-- The old dispatches (approve-sticker, change-club, edit-city, trigger 004, poller) never depended on the queue.
BEGIN;
DROP TRIGGER IF EXISTS stickers_page_jobs ON public.stickers;
DROP TRIGGER IF EXISTS clubs_page_jobs ON public.clubs;
DROP FUNCTION IF EXISTS public.page_jobs_from_sticker(), public.page_jobs_from_club(),
  public.enqueue_page_job(text, bigint), public.page_jobs_waiting(), public.claim_page_jobs(text),
  public.finish_page_jobs(text, boolean, bigint[]), public.page_jobs_stuck(), public.page_jobs_due(),
  public.page_jobs_claimable();
DROP TABLE IF EXISTS public.page_jobs;
COMMIT;
