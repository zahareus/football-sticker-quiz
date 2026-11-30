-- 014: follows (subscriptions) + RPCs
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: ops/UI-UX/stickerhunt-3.0-proto/v3/SPEC.md §3 (014).
--
-- A follow = (follower, target_type, target_key). target_key is text: clubs.id,
-- countries.code, cities.slug, collections.id, profiles.id.
-- Reads (Victor's decision 2026-11-30: follower lists are public): everyone reads who
-- follows what (follower_id, target, created_at), except follows of collections the
-- reader cannot see. last_seen_at is private: not granted; my_follows() returns it to
-- the follower only (or to an owner acting as a virtual author).
-- Writes: no client grants; RPCs follow/unfollow/mark_seen via current_actor(p_act_as).
-- "N new" = approved stickers of the target with approved_at > last_seen_at; for a
-- collection use collection_items.added_at instead (computed by the 3.0 client).
-- Follows OF a deleted user/club/city are not cleaned here: account deletion and club
-- merges must DELETE FROM follows WHERE target_type=... AND target_key=... (SPEC).
-- When a collection turns private or is deleted, other people's follows of it go away.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.follows (
  follower_id  uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  target_type  text NOT NULL CHECK (target_type IN ('club', 'country', 'city', 'collection', 'user')),
  target_key   text NOT NULL CHECK (char_length(target_key) BETWEEN 1 AND 64),
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_id, target_type, target_key)
);
CREATE INDEX follows_target_idx ON public.follows (target_type, target_key);

ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.follows FROM anon, authenticated;
GRANT SELECT (follower_id, target_type, target_key, created_at) ON public.follows TO anon, authenticated;
-- collection follows only when that collection is visible to the reader (collections RLS)
CREATE POLICY "Read follows" ON public.follows FOR SELECT
  USING (target_type <> 'collection'
         OR EXISTS (SELECT 1 FROM public.collections c WHERE c.id::text = target_key));

-- canonical key: '0797' -> '797', UUID lower-case; NULL for junk (never a cast error)
CREATE FUNCTION public.follow_key(p_type text, p_key text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path = ''
AS $$
BEGIN
  IF p_type IN ('club', 'collection') THEN
    RETURN CASE WHEN btrim(p_key) ~ '^[0-9]{1,18}$' THEN btrim(p_key)::bigint::text END;
  ELSIF p_type = 'user' THEN
    RETURN btrim(p_key)::uuid::text;
  ELSE
    RETURN btrim(p_key);
  END IF;
EXCEPTION WHEN others THEN
  RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION public.follow_key(text, text) FROM PUBLIC, anon, authenticated;

-- ── RPCs ───────────────────────────────────────────────────────────────────────
CREATE FUNCTION public.follow(p_type text, p_key text, p_act_as uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as); v_key text := public.follow_key(p_type, p_key); v_ok boolean;
BEGIN
  IF v_key IS NULL THEN
    RAISE EXCEPTION 'cannot follow this' USING ERRCODE = 'P0002';
  END IF;
  v_ok := CASE p_type
    WHEN 'club'       THEN EXISTS (SELECT 1 FROM public.clubs WHERE id::text = v_key)
    WHEN 'country'    THEN EXISTS (SELECT 1 FROM public.countries WHERE code = v_key)
    WHEN 'city'       THEN EXISTS (SELECT 1 FROM public.cities WHERE slug = v_key)
    WHEN 'collection' THEN EXISTS (SELECT 1 FROM public.collections
                             WHERE id::text = v_key AND (NOT is_private OR owner_id = v_actor))
    WHEN 'user'       THEN v_key <> v_actor::text AND EXISTS (SELECT 1 FROM public.profiles WHERE id::text = v_key)
    ELSE false END;
  IF NOT coalesce(v_ok, false) THEN
    RAISE EXCEPTION 'cannot follow this' USING ERRCODE = 'P0002';
  END IF;
  IF (SELECT count(*) FROM public.follows WHERE follower_id = v_actor) >= 2000 THEN
    RAISE EXCEPTION 'follow limit reached' USING ERRCODE = '54000';
  END IF;
  INSERT INTO public.follows (follower_id, target_type, target_key)
  VALUES (v_actor, p_type, v_key)
  ON CONFLICT DO NOTHING;
END $$;

CREATE FUNCTION public.unfollow(p_type text, p_key text, p_act_as uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM public.follows
   WHERE follower_id = public.current_actor(p_act_as) AND target_type = p_type
     AND target_key = public.follow_key(p_type, p_key);
END $$;

CREATE FUNCTION public.mark_seen(p_type text, p_key text, p_act_as uuid DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  UPDATE public.follows SET last_seen_at = now()
   WHERE follower_id = public.current_actor(p_act_as) AND target_type = p_type
     AND target_key = public.follow_key(p_type, p_key);
END $$;

-- the actor's own follows with last_seen_at (for "N new")
CREATE FUNCTION public.my_follows(p_act_as uuid DEFAULT NULL)
RETURNS TABLE (target_type text, target_key text, created_at timestamptz, last_seen_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT f.target_type, f.target_key, f.created_at, f.last_seen_at
    FROM public.follows f WHERE f.follower_id = public.current_actor(p_act_as)
$$;

-- public follower count; 0 for a private collection
CREATE FUNCTION public.follower_count(p_type text, p_key text)
RETURNS integer
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT CASE WHEN p_type = 'collection' AND EXISTS (SELECT 1 FROM public.collections
                    WHERE id::text = public.follow_key(p_type, p_key) AND is_private) THEN 0
              ELSE (SELECT count(*)::int FROM public.follows
                     WHERE target_type = p_type AND target_key = public.follow_key(p_type, p_key)) END
$$;

REVOKE ALL ON FUNCTION public.follow(text, text, uuid), public.unfollow(text, text, uuid),
  public.mark_seen(text, text, uuid), public.my_follows(uuid), public.follower_count(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.follow(text, text, uuid), public.unfollow(text, text, uuid),
  public.mark_seen(text, text, uuid), public.my_follows(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.follower_count(text, text) TO anon, authenticated;

-- collection turned private or deleted: drop other people's follows of it
CREATE FUNCTION public.collection_follows_cleanup()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    DELETE FROM public.follows WHERE target_type = 'collection' AND target_key = OLD.id::text;
    RETURN OLD;
  END IF;
  IF NEW.is_private AND NOT OLD.is_private THEN
    DELETE FROM public.follows
     WHERE target_type = 'collection' AND target_key = NEW.id::text AND follower_id <> NEW.owner_id;
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.collection_follows_cleanup() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER collections_follows_cleanup
  AFTER UPDATE OF is_private OR DELETE ON public.collections
  FOR EACH ROW EXECUTE FUNCTION public.collection_follows_cleanup();

-- Self-check
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['public.follow(text, text, uuid)', 'public.unfollow(text, text, uuid)',
                           'public.mark_seen(text, text, uuid)', 'public.my_follows(uuid)'] LOOP
    IF has_function_privilege('anon', f, 'EXECUTE') OR NOT has_function_privilege('authenticated', f, 'EXECUTE') THEN
      RAISE EXCEPTION '014: wrong EXECUTE grants on %', f;
    END IF;
  END LOOP;
  IF NOT has_function_privilege('anon', 'public.follower_count(text, text)', 'EXECUTE')
  OR has_function_privilege('authenticated', 'public.collection_follows_cleanup()', 'EXECUTE')
  OR has_table_privilege('anon', 'public.follows', 'INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_column_privilege('anon', 'public.follows', 'last_seen_at', 'SELECT')
  OR has_column_privilege('authenticated', 'public.follows', 'last_seen_at', 'SELECT')
  OR NOT has_column_privilege('anon', 'public.follows', 'follower_id', 'SELECT')
  OR has_table_privilege('authenticated', 'public.follows', 'INSERT,UPDATE,DELETE,TRUNCATE')
  OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.follows'::regclass)
  OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'follows') <> 1
  THEN RAISE EXCEPTION '014: privileges/RLS not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback (before 3.0 writes follows; after that pg_dump -t follows first):
-- BEGIN;
-- DROP TRIGGER collections_follows_cleanup ON public.collections;
-- DROP FUNCTION public.my_follows(uuid), public.collection_follows_cleanup(), public.follower_count(text, text), public.follow_key(text, text),
--   public.mark_seen(text, text, uuid), public.unfollow(text, text, uuid), public.follow(text, text, uuid);
-- DROP TABLE public.follows;
-- COMMIT;
