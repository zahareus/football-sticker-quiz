-- Test for 008. Read-only. Expected AFTER 008: every row ok = true.
-- Baseline 2026-11-30 (before 008): 10 rows false (the hole), 5 true.
-- PostgREST runs client requests as anon/authenticated, so these privilege
-- checks are what it enforces. (SET ROLE simulation is not allowed for the
-- MCP/Management role; behaviour for anon is checked with curl, see below.)

select * from (values
 ('authenticated cannot UPDATE can_upload', NOT has_column_privilege('authenticated','public.profiles','can_upload','UPDATE')),
 ('authenticated cannot UPDATE can_edit',   NOT has_column_privilege('authenticated','public.profiles','can_edit','UPDATE')),
 ('authenticated cannot UPDATE id',         NOT has_column_privilege('authenticated','public.profiles','id','UPDATE')),
 ('authenticated cannot INSERT can_upload', NOT has_column_privilege('authenticated','public.profiles','can_upload','INSERT')),
 ('authenticated cannot INSERT can_edit',   NOT has_column_privilege('authenticated','public.profiles','can_edit','INSERT')),
 ('authenticated can UPDATE username',      has_column_privilege('authenticated','public.profiles','username','UPDATE')),
 ('authenticated can UPDATE updated_at',    has_column_privilege('authenticated','public.profiles','updated_at','UPDATE')),
 ('authenticated can INSERT id',            has_column_privilege('authenticated','public.profiles','id','INSERT')),
 ('anon has no INSERT',                     NOT has_any_column_privilege('anon','public.profiles','INSERT')),
 ('anon has no UPDATE',                     NOT has_any_column_privilege('anon','public.profiles','UPDATE')),
 ('anon has no DELETE',                     NOT has_table_privilege('anon','public.profiles','DELETE')),
 ('authenticated has no DELETE',            NOT has_table_privilege('authenticated','public.profiles','DELETE')),
 ('nobody client-side can TRUNCATE',        NOT has_table_privilege('authenticated','public.profiles','TRUNCATE') AND NOT has_table_privilege('anon','public.profiles','TRUNCATE')),
 ('anon can SELECT',                        has_table_privilege('anon','public.profiles','SELECT')),
 ('authenticated can SELECT',               has_table_privilege('authenticated','public.profiles','SELECT'))
) t(check_name, ok) order by ok, check_name;

-- Behaviour (after 008), anon key from the site's public JS:
--   curl -X PATCH "$SB/rest/v1/profiles?id=eq.<any>" -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
--        -H 'Content-Type: application/json' -d '{"can_upload":true}'   → 401/403 (42501)
--   curl "$SB/rest/v1/profiles?select=id,username&limit=1" -H "apikey: $ANON"  → 200
-- Signed-in check: change nickname on the site → saved.
