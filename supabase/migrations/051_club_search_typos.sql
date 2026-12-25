-- 051: search_clubs puts the club the person meant first. word_similarity alone (037) ranked "sporitng" as Helmond
-- Sport … Sporting CP 5th and missed "chlesea", "schlake" entirely, so a member could propose Chelsea as a new club.
-- Now: edits between q and the closest run of as many words of the name (1 from 4 letters, 2 from 6), then stickers.
-- Same signature and grants (CREATE OR REPLACE keeps them). Rollback: 051_rollback.sql.
BEGIN;
SET LOCAL lock_timeout = '2s';

CREATE EXTENSION IF NOT EXISTS fuzzystrmatch WITH SCHEMA extensions;

-- ponytail: no index, ~830 clubs scanned per call; add a trigram index on club_key(name) past ~20k clubs
CREATE OR REPLACE FUNCTION public.search_clubs(q text)
RETURNS TABLE (id bigint, name text, country text)
LANGUAGE sql
STABLE
SET search_path = ''
AS $$
  WITH k AS (SELECT s.k, cardinality(string_to_array(s.k, ' ')) AS n,
                    CASE WHEN length(s.k) < 4 THEN -1 WHEN length(s.k) < 6 THEN 1 ELSE 2 END AS lim
               FROM (SELECT btrim(left(public.club_key(left(q, 80)), 80)) AS k) s),
       c AS (SELECT cl.id, cl.name, cl.country, x.ck, extensions.word_similarity(k.k, x.ck) AS ws,
                    (SELECT min(extensions.levenshtein(k.k, left(array_to_string(w.a[i:i + k.n - 1], ' '), 100)))
                       FROM (SELECT string_to_array(x.ck, ' ') AS a) w,
                            generate_series(1, cardinality(w.a) - k.n + 1) i) AS d
               FROM public.clubs cl, k, LATERAL (SELECT public.club_key(cl.name) AS ck) x
              WHERE k.k <> ''),
       hit AS (SELECT c.*, k.k, coalesce(c.d <= k.lim, false) AS near
                 FROM c, k
                WHERE c.ck LIKE '%' || k.k || '%' OR c.ws >= 0.4 OR c.d <= k.lim)
  SELECT h.id, h.name, h.country
    FROM hit h
   ORDER BY (h.ck LIKE h.k || '%') DESC,
            ((' ' || h.ck) LIKE ('% ' || h.k || '%')) DESC,
            h.near DESC,
            CASE WHEN h.near THEN h.d END,
            CASE WHEN h.near THEN (SELECT count(*) FROM public.stickers s WHERE s.club_id = h.id) END DESC,
            h.ws DESC,
            h.name
   LIMIT 10
$$;

COMMIT;
