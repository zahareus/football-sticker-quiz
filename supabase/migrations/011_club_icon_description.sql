-- 011: clubs.icon_url and clubs.description (nullable, no backfill)
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: ops/UI-UX/stickerhunt-3.0-proto/v3/SPEC.md §3 (011).
--
-- Columns only. ADD COLUMN is DDL: it fires no row trigger, so clubs_changed_webhook
-- (004) does not run and no page regenerates. No mass UPDATE (iron rule).
--
-- Deliberately NOT here: adding icon_url/description to notify_club_changed()'s
-- watched row and to the n8n poller qESondLX2tc7dMmH WATCHED list. Current templates
-- do not render these fields, so watching them now would only trigger useless
-- regenerations (and lose dispatches in GitHub's queue) while crests are loaded.
-- Do it together with the 3.0 templates (SPEC §7 step 3), before the full regen.
-- Club text from Wikipedia stays in wiki-cache.json until the owner writes description.

BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.clubs
  ADD COLUMN icon_url    text,
  ADD COLUMN description text;

COMMIT;

-- Rollback:
-- ALTER TABLE public.clubs DROP COLUMN icon_url, DROP COLUMN description;
