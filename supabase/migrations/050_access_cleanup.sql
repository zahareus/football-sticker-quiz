-- 050: close what anonymous callers do not need, pin search_path, sign the club webhook.
-- 1. notify_club_changed (trigger only), can_edit_me / can_upload_me (policies for signed-in people; false for anon
--    anyway), get_percentile_rank / get_sticker_rank (no page calls them since 3.0): no EXECUTE for clients that
--    do not need it. Triggers do not check EXECUTE when they fire.
--    Left open on purpose: page_jobs_due (n8n poller asks with the publishable key), owner_sees_virtual (the
--    collections read policy runs it for anon), follower_count (public number), get_battle_pair / submit_vote
--    (Battle), record_quiz_answer (goes with the decision about the games), increment_sticker_views.
-- 2. The five functions the advisor lists get search_path = public, pg_temp (their bodies use bare table names).
-- 3. notify_club_changed sends x-webhook-secret from Vault. The value is made here, in the database, and is never
--    in git. n8n "SH club changed (webhook)" starts to require it only AFTER this is applied.
--    No secret -> the request goes unsigned and n8n answers 403; any error is swallowed. Either way the club write
--    goes through, and page_jobs + the 10-min poller pick it up (up to ~16 min instead of ~25 s).
--    Check: select status_code, count(*) from net._http_response group by 1;  Never expose schema net in the API:
--    its request queue holds the header.
-- Rollback: 050_rollback.sql (n8n back to "no authentication" FIRST).
BEGIN;
SET LOCAL lock_timeout = '5s';

REVOKE EXECUTE ON FUNCTION public.notify_club_changed() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.can_edit_me(), public.can_upload_me() FROM PUBLIC, anon;
REVOKE EXECUTE ON FUNCTION public.get_percentile_rank(smallint, integer), public.get_sticker_rank(integer)
  FROM PUBLIC, anon, authenticated;

ALTER FUNCTION public.get_battle_pair(text) SET search_path = public, pg_temp;
ALTER FUNCTION public.submit_vote(text, integer, integer, integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.record_quiz_answer(integer, boolean) SET search_path = public, pg_temp;
ALTER FUNCTION public.get_percentile_rank(smallint, integer) SET search_path = public, pg_temp;
ALTER FUNCTION public.get_sticker_rank(integer) SET search_path = public, pg_temp;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM vault.secrets WHERE name = 'n8n_club_webhook') THEN
    PERFORM vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'n8n_club_webhook',
                                'x-webhook-secret for n8n NYYH4Oqul9f5g7jw (050)');
  END IF;
END $$;

-- the 025 function; new: the x-webhook-secret header
CREATE OR REPLACE FUNCTION public.notify_club_changed()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  -- Watched fields = everything rendered on club/country pages.
  -- Keep in sync with the poller's WATCHED list (n8n qESondLX2tc7dMmH).
  if tg_op = 'UPDATE' and (
    row(new.name, new.country, new.city, new.media, new.web, new.icon_url, new.description)
    is not distinct from
    row(old.name, old.country, old.city, old.media, old.web, old.icon_url, old.description)
  ) then
    return new;
  end if;

  begin
    perform net.http_post(
      url := 'https://n8n.ontext.info/webhook/c5012bfa-a281-4c0e-ba46-7c48cab5a2aa',
      body := jsonb_build_object('club_id', new.id, 'op', tg_op),
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-webhook-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'n8n_club_webhook'))
    );
  exception when others then
    null; -- never block a write to clubs because of notification plumbing
  end;

  return new;
end $function$;

-- Self-check. The trigger swallows errors, so prove here that a club edit really queues a signed request; the write
-- sits in a sub-block that is always rolled back (clubs, page_jobs and the pg_net queue row go with it).
DO $$
DECLARE v_msg text; n int;
BEGIN
  ASSERT NOT has_function_privilege('anon', 'public.notify_club_changed()', 'EXECUTE')
     AND NOT has_function_privilege('authenticated', 'public.notify_club_changed()', 'EXECUTE'), '050: notify_club_changed';
  ASSERT NOT has_function_privilege('anon', 'public.can_edit_me()', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.can_upload_me()', 'EXECUTE'), '050: can_*_me open to anon';
  ASSERT has_function_privilege('authenticated', 'public.can_edit_me()', 'EXECUTE')
     AND has_function_privilege('authenticated', 'public.can_upload_me()', 'EXECUTE'), '050: policies need can_*_me';
  ASSERT NOT has_function_privilege('anon', 'public.get_sticker_rank(integer)', 'EXECUTE')
     AND NOT has_function_privilege('anon', 'public.get_percentile_rank(smallint, integer)', 'EXECUTE'), '050: rank';
  ASSERT has_function_privilege('anon', 'public.page_jobs_due()', 'EXECUTE')
     AND has_function_privilege('anon', 'public.owner_sees_virtual(uuid)', 'EXECUTE')
     AND has_function_privilege('anon', 'public.get_battle_pair(text)', 'EXECUTE')
     AND has_function_privilege('anon', 'public.submit_vote(text, integer, integer, integer)', 'EXECUTE'), '050: closed too much';
  BEGIN
    UPDATE public.clubs SET description = coalesce(description, '') || ' ' WHERE id = (SELECT min(id) FROM public.clubs);
    SELECT count(*) INTO n FROM net.http_request_queue
     WHERE url LIKE '%/webhook/c5012bfa-%' AND length(headers->>'x-webhook-secret') = 64;
    RAISE EXCEPTION 'selftest %', n;
  EXCEPTION WHEN raise_exception THEN v_msg := SQLERRM;
  END;
  IF v_msg IS DISTINCT FROM 'selftest 1' THEN RAISE EXCEPTION '050 self-check: signed request missing (%)', v_msg; END IF;
END $$;

-- Battle and the quiz counter really run as anon with the new search_path; votes and ratings are rolled back.
DO $$
DECLARE p json; r json; v_msg text;
BEGIN
  BEGIN
    SET LOCAL ROLE anon;
    p := public.get_battle_pair('selftest_050');
    r := public.submit_vote('selftest_050', (p->'sticker_a'->>'id')::int, (p->'sticker_b'->>'id')::int,
                            (p->'sticker_a'->>'id')::int);
    PERFORM public.record_quiz_answer((p->'sticker_a'->>'id')::int, true);
    RAISE EXCEPTION 'battle %', r->>'ok';
  EXCEPTION WHEN raise_exception THEN v_msg := SQLERRM;
  END;
  IF v_msg IS DISTINCT FROM 'battle true' THEN RAISE EXCEPTION '050 battle self-check: %', v_msg; END IF;
  PERFORM public.get_sticker_rank(1), public.get_percentile_rank(1::smallint, 1);
END $$;

COMMIT;
