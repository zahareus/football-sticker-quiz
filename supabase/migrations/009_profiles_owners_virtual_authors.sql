-- 009: profile fields for 3.0, owners, virtual authors, current_actor()
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: ops/UI-UX/stickerhunt-3.0-proto/v3/SPEC.md §3 (009) + VIRTUAL-AUTHORS.md.
--
-- Nothing visible changes on the current site:
--   * new profiles columns are nullable / defaulted; the client never writes them
--     (008 left new columns without client write grants);
--   * owners / virtual_authors are separate tables with NO client privileges, so
--     "which authors are virtual" is never readable from the browser. profiles stays
--     publicly readable as today (incl. can_upload/can_edit, until profiles_public at 3.0);
--   * current_actor() is only for SECURITY DEFINER RPCs (013-018, owned by postgres),
--     not callable by clients. It RAISES on a disallowed act_as or a missing user, so a
--     wrong "Act as" never silently writes as the owner.
--
-- handle: URL id of a profile (/u.html?h=<handle>). Backfilled from username for the
-- existing 24 rows; new sign-ups get NULL until 3.0 profile code sets it via RPC.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- 1. Profile fields
ALTER TABLE public.profiles
  ADD COLUMN handle       text,
  ADD COLUMN display_name text,
  ADD COLUMN avatar_url   text,
  ADD COLUMN country      text,
  ADD COLUMN karma        integer NOT NULL DEFAULT 0;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_handle_format CHECK (handle ~ '^[a-z0-9_]{2,30}$');
CREATE UNIQUE INDEX profiles_handle_key ON public.profiles (handle);

-- backfill (24 rows; no triggers on profiles)
UPDATE public.profiles SET display_name = username WHERE display_name IS NULL;
UPDATE public.profiles p SET handle = h.handle
FROM (
  SELECT id,
         CASE WHEN length(s) >= 2 THEN left(s, 30)
              ELSE 'user_' || left(replace(id::text, '-', ''), 8) END AS handle
  FROM (SELECT id,
               trim(both '_' from regexp_replace(lower(coalesce(username, '')), '[^a-z0-9]+', '_', 'g')) AS s
        FROM public.profiles) x
) h
WHERE p.id = h.id AND p.handle IS NULL;

-- 2. Owners: who may run admin RPCs and act as virtual authors
CREATE TABLE public.owners (
  user_id    uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.owners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owners FROM anon, authenticated;

-- the single current owner = the only profile with can_edit (zahareus / DUCKwood)
INSERT INTO public.owners (user_id)
SELECT id FROM public.profiles WHERE can_edit;

-- 3. Virtual authors: accounts without login, managed by an owner
CREATE TABLE public.virtual_authors (
  user_id    uuid PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  created_by uuid NOT NULL REFERENCES public.owners(user_id),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.virtual_authors ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.virtual_authors FROM anon, authenticated;

-- 4. Who is acting: the caller, or a virtual author when an owner switches to one.
--    Not signed in -> error. act_as given but not (caller is owner AND target is virtual) -> error.
CREATE FUNCTION public.current_actor(p_act_as uuid DEFAULT NULL)
RETURNS uuid
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'not signed in' USING ERRCODE = '42501';
  END IF;
  IF p_act_as IS NULL OR p_act_as = auth.uid() THEN
    RETURN auth.uid();
  END IF;
  IF EXISTS (SELECT 1 FROM public.owners o WHERE o.user_id = auth.uid())
     AND EXISTS (SELECT 1 FROM public.virtual_authors v WHERE v.user_id = p_act_as) THEN
    RETURN p_act_as;
  END IF;
  RAISE EXCEPTION 'act_as not permitted' USING ERRCODE = '42501';
END
$$;
REVOKE ALL ON FUNCTION public.current_actor(uuid) FROM PUBLIC, anon, authenticated;

-- 5. Self-check: abort instead of a half-applied state
DO $$ BEGIN
  IF (SELECT count(*) FROM public.owners) <> 1 THEN
    RAISE EXCEPTION '009: expected exactly 1 owner, got %', (SELECT count(*) FROM public.owners);
  END IF;
  IF EXISTS (SELECT 1 FROM public.profiles WHERE handle IS NULL) THEN
    RAISE EXCEPTION '009: some existing profiles got no handle';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.owners o JOIN public.profiles p ON p.id = o.user_id WHERE p.username = 'DUCKwood') THEN
    RAISE EXCEPTION '009: owner is not DUCKwood';
  END IF;
  IF has_table_privilege('authenticated','public.owners','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('anon','public.owners','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('authenticated','public.virtual_authors','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('anon','public.virtual_authors','SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_function_privilege('authenticated','public.current_actor(uuid)','EXECUTE')
  OR has_function_privilege('anon','public.current_actor(uuid)','EXECUTE')
  OR has_column_privilege('authenticated','public.profiles','handle','UPDATE,INSERT')
  OR has_column_privilege('authenticated','public.profiles','karma','UPDATE,INSERT')
  OR has_column_privilege('authenticated','public.profiles','display_name','UPDATE,INSERT')
  OR has_column_privilege('authenticated','public.profiles','avatar_url','UPDATE,INSERT')
  OR has_column_privilege('authenticated','public.profiles','country','UPDATE,INSERT')
  OR NOT has_column_privilege('authenticated','public.profiles','username','INSERT')
  OR NOT has_column_privilege('authenticated','public.profiles','id','INSERT')
  THEN RAISE EXCEPTION '009: privileges not as expected - rolled back';
  END IF;
END $$;

COMMIT;

-- Rollback (only before 010+ RPCs depend on current_actor and before 3.0 writes the new columns;
-- after that: pg_dump -t profiles -t owners -t virtual_authors first):
-- BEGIN;
-- DROP FUNCTION public.current_actor(uuid);
-- DROP TABLE public.virtual_authors;
-- DROP TABLE public.owners;
-- ALTER TABLE public.profiles DROP COLUMN handle, DROP COLUMN display_name,
--   DROP COLUMN avatar_url, DROP COLUMN country, DROP COLUMN karma;
-- COMMIT;
