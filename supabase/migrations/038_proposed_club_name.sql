-- 038: a sticker waiting with a proposed club (037) shows that name to its author and the owner (/s.html, /me.html)
-- instead of 'Club unknown'. Same signatures and grants (CREATE OR REPLACE). Rollback: 038_rollback.sql.
BEGIN;
CREATE OR REPLACE FUNCTION public.my_sticker(p_id bigint, p_act_as uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id bigint, club_id bigint, club_name text, image_url text, status text, reject_reason text, location text, found date, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT s.id, s.club_id, coalesce(c.name, s.proposed_club_name || ' (new club)'), s.image_url, s.status, s.reject_reason, s.location, s.found, s.created_at
    FROM public.stickers s LEFT JOIN public.clubs c ON c.id = s.club_id
   WHERE s.id = p_id
     AND (s.author_id = public.current_actor(p_act_as) OR public.is_owner());
$function$;
CREATE OR REPLACE FUNCTION public.my_stickers(p_act_as uuid DEFAULT NULL::uuid)
 RETURNS TABLE(id bigint, club_name text, image_url text, status text, location text, created_at timestamp with time zone)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT s.id, coalesce(c.name, s.proposed_club_name || ' (new club)'), s.image_url, s.status, s.location, s.created_at
    FROM public.stickers s LEFT JOIN public.clubs c ON c.id = s.club_id
   WHERE s.author_id = public.current_actor(p_act_as) AND s.status <> 'approved'
   ORDER BY s.created_at DESC
   LIMIT 200;
$function$;
COMMIT;
