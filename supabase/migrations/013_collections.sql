-- 013: people's collections (collections, collection_items) + RPCs
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: ops/UI-UX/stickerhunt-3.0-proto/v3/SPEC.md §3 (013).
--
-- Reads: public collections (and their items) are readable by everyone; private ones
-- only by their owner, and by site owners for VIRTUAL authors' collections only (so
-- "Act as" works; real people's private collections stay private from the admin too).
-- Writes: NO client grants. Only the SECURITY DEFINER RPCs below write, and each takes
-- the acting user from current_actor(p_act_as) (009): a user, or an owner acting as a
-- virtual author. Only approved stickers can be saved.
-- Not here: follows (014), people's collection pages (3.0 UI). No slug: people's
-- collections are noindex (decision Р3), so /c.html?id=<id> is enough.

BEGIN;
SET LOCAL lock_timeout = '5s';

-- helper for RLS: may the caller (a site owner) see this author's private things?
-- Only when the author is virtual. owners/virtual_authors have no client grants.
CREATE FUNCTION public.owner_sees_virtual(p_author uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$ SELECT EXISTS (SELECT 1 FROM public.owners WHERE user_id = auth.uid())
         AND EXISTS (SELECT 1 FROM public.virtual_authors WHERE user_id = p_author) $$;
REVOKE ALL ON FUNCTION public.owner_sees_virtual(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.owner_sees_virtual(uuid) TO anon, authenticated;

CREATE TABLE public.collections (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  owner_id    uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  name        text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60 AND name ~ '[^[:space:]]'),
  description text CHECK (char_length(description) <= 300),
  icon_emoji  text CHECK (char_length(icon_emoji) <= 16),
  icon_url    text CHECK (icon_url ~ '^https://rbmeslzlbsolkxnvesqb\.supabase\.co/storage/' AND char_length(icon_url) <= 500),
  is_private  boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX collections_owner_idx ON public.collections (owner_id);

CREATE TABLE public.collection_items (
  collection_id bigint NOT NULL REFERENCES public.collections(id) ON DELETE CASCADE,
  sticker_id    bigint NOT NULL REFERENCES public.stickers(id) ON DELETE CASCADE,
  added_at      timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (collection_id, sticker_id)
);
CREATE INDEX collection_items_sticker_idx ON public.collection_items (sticker_id);

ALTER TABLE public.collections      ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.collection_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.collections, public.collection_items FROM anon, authenticated;
GRANT SELECT ON public.collections, public.collection_items TO anon, authenticated;

CREATE POLICY "Read public or own collections" ON public.collections FOR SELECT
  USING (NOT is_private OR owner_id = (SELECT auth.uid()) OR public.owner_sees_virtual(owner_id));
-- items follow their collection's visibility (subquery runs under collections' RLS)
CREATE POLICY "Read items of visible collections" ON public.collection_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.collections c WHERE c.id = collection_id));

-- ── RPCs ───────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.create_collection(
  p_name text, p_description text DEFAULT NULL, p_icon_emoji text DEFAULT NULL,
  p_icon_url text DEFAULT NULL, p_is_private boolean DEFAULT false, p_act_as uuid DEFAULT NULL)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as); v_id bigint;
BEGIN
  IF (SELECT count(*) FROM public.collections WHERE owner_id = v_actor) >= 200 THEN
    RAISE EXCEPTION 'collection limit reached' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.collections (owner_id, name, description, icon_emoji, icon_url, is_private)
  VALUES (v_actor, btrim(p_name), nullif(btrim(p_description), ''), nullif(btrim(p_icon_emoji), ''),
          nullif(btrim(p_icon_url), ''), coalesce(p_is_private, false))
  RETURNING id INTO v_id;
  RETURN v_id;
END $$;

-- every field is required on purpose: a partial call must not silently make a private
-- collection public or wipe its description/icon (pass the current values to keep them)
CREATE FUNCTION public.update_collection(
  p_id bigint, p_name text, p_description text, p_icon_emoji text,
  p_icon_url text, p_is_private boolean, p_act_as uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as);
BEGIN
  UPDATE public.collections
     SET name = btrim(p_name), description = nullif(btrim(p_description), ''),
         icon_emoji = nullif(btrim(p_icon_emoji), ''), icon_url = nullif(btrim(p_icon_url), ''),
         is_private = coalesce(p_is_private, is_private), updated_at = now()
   WHERE id = p_id AND owner_id = v_actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'collection not found' USING ERRCODE = 'P0002'; END IF;
END $$;

CREATE FUNCTION public.delete_collection(p_id bigint, p_act_as uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as);
BEGIN
  DELETE FROM public.collections WHERE id = p_id AND owner_id = v_actor;
  IF NOT FOUND THEN RAISE EXCEPTION 'collection not found' USING ERRCODE = 'P0002'; END IF;
END $$;

CREATE FUNCTION public.save_sticker(p_collection_id bigint, p_sticker_id bigint, p_act_as uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.collections WHERE id = p_collection_id AND owner_id = v_actor) THEN
    RAISE EXCEPTION 'collection not found' USING ERRCODE = 'P0002';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.stickers WHERE id = p_sticker_id AND status = 'approved') THEN
    RAISE EXCEPTION 'sticker not found' USING ERRCODE = 'P0002';
  END IF;
  IF (SELECT count(*) FROM public.collection_items WHERE collection_id = p_collection_id) >= 5000 THEN
    RAISE EXCEPTION 'collection is full' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.collection_items (collection_id, sticker_id)
  VALUES (p_collection_id, p_sticker_id)
  ON CONFLICT DO NOTHING;
  UPDATE public.collections SET updated_at = now() WHERE id = p_collection_id;
END $$;

CREATE FUNCTION public.unsave_sticker(p_collection_id bigint, p_sticker_id bigint, p_act_as uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as);
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.collections WHERE id = p_collection_id AND owner_id = v_actor) THEN
    RAISE EXCEPTION 'collection not found' USING ERRCODE = 'P0002';
  END IF;
  DELETE FROM public.collection_items WHERE collection_id = p_collection_id AND sticker_id = p_sticker_id;
END $$;

REVOKE ALL ON FUNCTION
  public.create_collection(text, text, text, text, boolean, uuid),
  public.update_collection(bigint, text, text, text, text, boolean, uuid),
  public.delete_collection(bigint, uuid),
  public.save_sticker(bigint, bigint, uuid),
  public.unsave_sticker(bigint, bigint, uuid)
FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION
  public.create_collection(text, text, text, text, boolean, uuid),
  public.update_collection(bigint, text, text, text, text, boolean, uuid),
  public.delete_collection(bigint, uuid),
  public.save_sticker(bigint, bigint, uuid),
  public.unsave_sticker(bigint, bigint, uuid)
TO authenticated;

-- Self-check
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.create_collection(text, text, text, text, boolean, uuid)',
    'public.update_collection(bigint, text, text, text, text, boolean, uuid)',
    'public.delete_collection(bigint, uuid)', 'public.save_sticker(bigint, bigint, uuid)',
    'public.unsave_sticker(bigint, bigint, uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '013: wrong EXECUTE grants on %', f;
    END IF;
  END LOOP;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.collections'::regclass)
  OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.collection_items'::regclass)
  OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'collections') <> 1
  OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'collection_items') <> 1
  THEN RAISE EXCEPTION '013: RLS/policies not as expected'; END IF;
  IF has_table_privilege('anon','public.collections','INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('authenticated','public.collections','INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('anon','public.collection_items','INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('authenticated','public.collection_items','INSERT,UPDATE,DELETE,TRUNCATE')
  OR NOT has_table_privilege('anon','public.collections','SELECT')
  OR NOT has_function_privilege('anon','public.owner_sees_virtual(uuid)','EXECUTE')
  THEN RAISE EXCEPTION '013: privileges not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback (before 3.0 writes collections; after that pg_dump -t collections -t collection_items first):
-- BEGIN;
-- DROP FUNCTION public.unsave_sticker(bigint, bigint, uuid), public.save_sticker(bigint, bigint, uuid),
--   public.delete_collection(bigint, uuid),
--   public.update_collection(bigint, text, text, text, text, boolean, uuid),
--   public.create_collection(text, text, text, text, boolean, uuid);
-- DROP TABLE public.collection_items; DROP TABLE public.collections;
-- DROP FUNCTION public.owner_sees_virtual(uuid);
-- COMMIT;
