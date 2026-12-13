-- 042: the owner creates a club from /admin.html "Waiting for a club" (Victor 13.12.2026): people named a club that
-- is not in the catalogue. Same rules as a new club at approval (set_pending_sticker_club, 037): the country's flag
-- goes in front of the name, and a club with the same name key in the same country is reused, never copied.
-- Owner only (is_owner); the club INSERT fires trigger 004 like any club. Rollback: 042_rollback.sql.
BEGIN;

CREATE FUNCTION public.create_club(p_name text, p_country text)
RETURNS TABLE(out_club_id bigint, out_created boolean)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE v_name text := nullif(btrim(regexp_replace(p_name, '\s+', ' ', 'g')), '');
        v_club bigint; v_created boolean := false; v_flag text;
BEGIN
  IF NOT public.is_owner() THEN
    RAISE EXCEPTION 'owners only' USING ERRCODE = '42501';
  END IF;
  IF v_name IS NULL OR char_length(v_name) NOT BETWEEN 2 AND 80 OR v_name ~ '[<>"[:cntrl:]]' THEN
    RAISE EXCEPTION 'bad club name' USING ERRCODE = '22023';
  END IF;
  SELECT co.flag INTO v_flag FROM public.countries co WHERE co.code = p_country;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'country not found' USING ERRCODE = 'P0002';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext('club:' || p_country || ':' || public.club_key(v_name)));
  SELECT c.id INTO v_club FROM public.clubs c
   WHERE c.country = p_country AND public.club_key(c.name) = public.club_key(v_name)
   ORDER BY c.id LIMIT 1;
  IF v_club IS NULL THEN
    INSERT INTO public.clubs (name, country)
    VALUES (concat_ws(' ', nullif(btrim(v_flag), ''), v_name), p_country)
    RETURNING id INTO v_club;
    v_created := true;
  END IF;
  RETURN QUERY SELECT v_club, v_created;
END $$;

REVOKE ALL ON FUNCTION public.create_club(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_club(text, text) TO authenticated, service_role;

COMMIT;
