-- Rollback of 051: search_clubs as in 037. fuzzystrmatch stays installed (unused, harmless).
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION public.search_clubs(q text)
RETURNS TABLE (id bigint, name text, country text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH k AS (SELECT public.club_key(left(q, 80)) AS k),
       c AS (SELECT cl.id, cl.name, cl.country, public.club_key(cl.name) AS ck FROM public.clubs cl)
  SELECT c.id, c.name, c.country
    FROM c, k
   WHERE k.k <> ''
     AND (c.ck LIKE '%' || k.k || '%' OR extensions.word_similarity(k.k, c.ck) >= 0.4)
   ORDER BY (c.ck LIKE k.k || '%') DESC,
            ((' ' || c.ck) LIKE ('% ' || k.k || '%')) DESC,
            extensions.word_similarity(k.k, c.ck) DESC,
            c.name
   LIMIT 10
$$;

COMMIT;
