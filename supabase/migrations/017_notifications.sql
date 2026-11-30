-- 017: notifications (links only) + mark_notifications_read + "new follower" source
--
-- ⚠️ Apply via Supabase Management API, NOT `supabase db push` (see 006).
-- Spec: SPEC.md §3 (017). Decision: a notification is only a link (kind + target), no text.
-- Victor's decision 2026-11-30: ship 017 reduced. Live source now: new_follower (trigger
-- on follows, de-duplicated per follower for 7 days). Other kinds exist in the CHECK and
-- get their sources with 015/018/012 step B (club_named, sticker_approved,
-- sticker_rejected) and a daily pg_cron job (new_stickers).
-- Reads: own notifications only (owner acting as a virtual author sees that author's).
-- Writes: no client grants; triggers / SECURITY DEFINER functions only.

BEGIN;
SET LOCAL lock_timeout = '5s';

CREATE TABLE public.notifications (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  kind        text NOT NULL CHECK (kind IN ('new_follower', 'club_named', 'sticker_approved',
                                            'sticker_rejected', 'new_stickers')),
  target_type text NOT NULL CHECK (target_type IN ('user', 'sticker', 'club', 'country', 'city', 'collection')),
  target_key  text NOT NULL CHECK (char_length(target_key) BETWEEN 1 AND 64),
  created_at  timestamptz NOT NULL DEFAULT now(),
  read_at     timestamptz
);
CREATE INDEX notifications_user_idx ON public.notifications (user_id, created_at DESC);
CREATE INDEX notifications_unread_idx ON public.notifications (user_id) WHERE read_at IS NULL;

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.notifications FROM anon, authenticated;
GRANT SELECT ON public.notifications TO authenticated;
CREATE POLICY "Read own notifications" ON public.notifications FOR SELECT
  USING (user_id = (SELECT auth.uid()) OR public.owner_sees_virtual(user_id));

-- mark the given ids (max 500) as read, or every unread one only with p_all => true.
-- NULL/empty p_ids without p_all changes nothing (a dropped JS key must not mean "all").
CREATE FUNCTION public.mark_notifications_read(p_ids bigint[] DEFAULT NULL, p_all boolean DEFAULT false,
                                               p_act_as uuid DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_actor uuid := public.current_actor(p_act_as); v_n integer;
BEGIN
  UPDATE public.notifications SET read_at = now()
   WHERE user_id = v_actor AND read_at IS NULL
     AND (coalesce(p_all, false) OR id = ANY ((coalesce(p_ids, '{}'::bigint[]))[1:500]));
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;
REVOKE ALL ON FUNCTION public.mark_notifications_read(bigint[], boolean, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_notifications_read(bigint[], boolean, uuid) TO authenticated;

-- source: someone followed a person -> that person gets a link to the follower's profile,
-- at most once per follower per 7 days (follow/unfollow loops do not spam)
CREATE FUNCTION public.notify_new_follower()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.notifications
                  WHERE user_id = NEW.target_key::uuid AND kind = 'new_follower'
                    AND target_key = NEW.follower_id::text
                    AND created_at > now() - interval '7 days') THEN
    INSERT INTO public.notifications (user_id, kind, target_type, target_key)
    VALUES (NEW.target_key::uuid, 'new_follower', 'user', NEW.follower_id::text);
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.notify_new_follower() FROM PUBLIC, anon, authenticated;
CREATE TRIGGER follows_notify_new_follower
  AFTER INSERT ON public.follows
  FOR EACH ROW WHEN (NEW.target_type = 'user')
  EXECUTE FUNCTION public.notify_new_follower();

-- Self-check
DO $$ BEGIN
  IF has_function_privilege('anon', 'public.mark_notifications_read(bigint[], boolean, uuid)', 'EXECUTE')
  OR NOT has_function_privilege('authenticated', 'public.mark_notifications_read(bigint[], boolean, uuid)', 'EXECUTE')
  OR has_function_privilege('authenticated', 'public.notify_new_follower()', 'EXECUTE')
  OR has_table_privilege('anon', 'public.notifications', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
  OR has_table_privilege('authenticated', 'public.notifications', 'INSERT,UPDATE,DELETE,TRUNCATE')
  OR NOT has_table_privilege('authenticated', 'public.notifications', 'SELECT')
  OR NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.notifications'::regclass)
  OR (SELECT count(*) FROM pg_policies WHERE schemaname = 'public' AND tablename = 'notifications') <> 1
  OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'follows_notify_new_follower')
  THEN RAISE EXCEPTION '017: privileges/RLS/trigger not as expected - rolled back'; END IF;
END $$;

COMMIT;

-- Rollback (before 3.0 shows notifications; after that pg_dump -t notifications first):
-- BEGIN;
-- DROP TRIGGER follows_notify_new_follower ON public.follows;
-- DROP FUNCTION public.notify_new_follower(), public.mark_notifications_read(bigint[], boolean, uuid);
-- DROP TABLE public.notifications;
-- COMMIT;
