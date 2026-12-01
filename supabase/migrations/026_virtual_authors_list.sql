-- 026: the owner's list of virtual authors (admin.html, tab Virtual authors; VIRTUAL-AUTHORS.md §1)
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- virtual_authors has no client privileges (009): which accounts are virtual is never readable from the browser.
-- This RPC answers that question only to owners. Creating an author = Edge Function create-virtual-author
-- (auth.users needs the service key); editing = update_profile with p_act_as (024).

BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE FUNCTION public.virtual_authors_list()
RETURNS TABLE (id uuid, display_name text, handle text, country text, stickers bigint, created_at timestamptz)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT public.is_owner() THEN RAISE EXCEPTION 'owners only' USING ERRCODE = '42501'; END IF;
  RETURN QUERY
  SELECT p.id, p.display_name, p.handle, p.country,
         (SELECT count(*) FROM public.stickers s WHERE s.author_id = p.id), v.created_at
    FROM public.virtual_authors v JOIN public.profiles p ON p.id = v.user_id
   ORDER BY p.display_name;
END $$;
REVOKE ALL ON FUNCTION public.virtual_authors_list() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.virtual_authors_list() TO authenticated;

DO $$ BEGIN
  IF has_function_privilege('anon', 'public.virtual_authors_list()', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.virtual_authors_list()', 'EXECUTE')
  THEN RAISE EXCEPTION '026: privileges not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback: BEGIN; DROP FUNCTION public.virtual_authors_list(); COMMIT;
