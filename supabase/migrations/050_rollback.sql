-- Rollback 050. FIRST set the n8n webhook node (NYYH4Oqul9f5g7jw) back to "no authentication", or club edits lose
-- their fast wake-up (the 10-min poller still picks them up). The Vault secret stays: it hurts nobody.
BEGIN;
GRANT EXECUTE ON FUNCTION public.notify_club_changed() TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.can_edit_me(), public.can_upload_me() TO anon;
GRANT EXECUTE ON FUNCTION public.get_percentile_rank(smallint, integer), public.get_sticker_rank(integer)
  TO PUBLIC, anon, authenticated;
ALTER FUNCTION public.get_battle_pair(text) RESET search_path;
ALTER FUNCTION public.submit_vote(text, integer, integer, integer) RESET search_path;
ALTER FUNCTION public.record_quiz_answer(integer, boolean) RESET search_path;
ALTER FUNCTION public.get_percentile_rank(smallint, integer) RESET search_path;
ALTER FUNCTION public.get_sticker_rank(integer) RESET search_path;

-- the 025 body, without the signature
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
      headers := '{"Content-Type": "application/json"}'::jsonb
    );
  exception when others then
    null; -- never block a write to clubs because of notification plumbing
  end;

  return new;
end $function$;
COMMIT;
