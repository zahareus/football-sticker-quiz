-- 008: close self-service privilege escalation on public.profiles
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
--
-- Context (snapshot 2026-11-30, ops/UI-UX/stickerhunt-3.0-proto/v3/db-snapshot-2026-11-30.md):
-- policy "Allow own profile update" lets a user UPDATE their whole row, and
-- "Enable insert for users based on user_id" lets them INSERT it with any
-- values. anon/authenticated held every table privilege (arwdDxt). So any
-- Google-signed-in user could set can_upload/can_edit = true and then insert
-- stickers/clubs and update any sticker/club (policies trust those flags).
--
-- What the client legitimately writes (shared.js, script.js):
--   INSERT (id, username, updated_at)   -- first login, random nickname
--   UPDATE (username, updated_at)       -- nickname change
--   (it also tries active_session_id, a column that does not exist; the
--    "column does not exist" error still names it, so its fallback keeps working)
-- can_upload / can_edit are only ever set by the owner (dashboard / service role).
--
-- Postgres: a column-level REVOKE does nothing while a table-level UPDATE
-- grant exists, so revoke everything and grant back only the needed columns.
-- Columns added later get NO write grant by default.
-- RLS policies are left as they are.

BEGIN;

REVOKE ALL ON public.profiles FROM anon, authenticated;

GRANT SELECT ON public.profiles TO anon, authenticated;
GRANT INSERT (id, username, updated_at) ON public.profiles TO authenticated;
GRANT UPDATE (username, updated_at) ON public.profiles TO authenticated;

-- Self-check: REVOKE only removes grants made by the current role (grantor was
-- `postgres` on 2026-11-30). If anything is still open, abort instead of a silent no-op.
DO $$ BEGIN
  IF has_column_privilege('authenticated','public.profiles','can_upload','UPDATE')
  OR has_column_privilege('authenticated','public.profiles','can_edit','UPDATE')
  OR has_column_privilege('authenticated','public.profiles','can_upload','INSERT')
  OR has_column_privilege('authenticated','public.profiles','can_edit','INSERT')
  OR has_column_privilege('authenticated','public.profiles','id','UPDATE')
  OR has_table_privilege('authenticated','public.profiles','DELETE')
  OR has_any_column_privilege('anon','public.profiles','INSERT')
  OR has_any_column_privilege('anon','public.profiles','UPDATE')
  OR has_table_privilege('anon','public.profiles','DELETE')
  OR NOT has_column_privilege('authenticated','public.profiles','username','UPDATE')
  THEN RAISE EXCEPTION '008: privileges not as expected (grantor / PUBLIC grant?) - rolled back';
  END IF;
END $$;

COMMIT;

-- New client-written column in future = explicit GRANT INSERT/UPDATE (col) here,
-- otherwise createUserProfile fails quietly (it logs and returns null).

-- Rollback (restores the previous, vulnerable state; only if login/nickname breaks):
-- BEGIN;
-- GRANT ALL ON public.profiles TO anon, authenticated;
-- COMMIT;
