import json, os, subprocess, sys, random
sys.path.insert(0, "."); from plan import P
random.seed(20261201)
lit = lambda x: "'" + x.replace("'", "''") + "'"
stmts = ["BEGIN;", "SET LOCAL lock_timeout = '5s';"]
for who, name, emo, desc, cond in P:
    days = random.randint(12, 85)
    stmts.append(f"""with a as (select p.id from profiles p join virtual_authors va on va.user_id = p.id where p.display_name = {lit(who)}),
c as (insert into collections (owner_id, name, description, icon_emoji, is_private, created_at, updated_at)
      select a.id, {lit(name)}, {lit(desc)}, {lit(emo)}, false, now() - interval '{days} days', now() - interval '{days} days' from a
      where not exists (select 1 from collections x where x.owner_id = a.id and x.name = {lit(name)}) returning id, created_at),
s as (select s.id, regexp_replace(cl.name, '^\\S+\\s+', '') club, cl.country cc, btrim(split_part(coalesce(s.location,''), ',', 1)) city
      from stickers s join clubs cl on cl.id = s.club_id where s.status = 'approved' and s.author_id = (select id from a))
insert into collection_items (collection_id, sticker_id, added_at)
select c.id, t.id, c.created_at + random() * (now() - c.created_at) from c, (select id from s where {cond} order by id desc limit 40) t;""")
stmts.append("""DO $$ DECLARE v_empty int; v_n int; BEGIN
  SELECT count(*) INTO v_n FROM collections c JOIN virtual_authors va ON va.user_id = c.owner_id;
  SELECT count(*) INTO v_empty FROM collections c JOIN virtual_authors va ON va.user_id = c.owner_id
   WHERE NOT EXISTS (SELECT 1 FROM collection_items i WHERE i.collection_id = c.id);
  IF v_n <> NCOLS OR v_empty <> 0 THEN RAISE EXCEPTION 'check failed: % collections, % empty', v_n, v_empty; END IF;
END $$;""".replace('NCOLS', str(len(P))))
stmts.append("COMMIT;")
sql = "\n".join(stmts)
open("apply.sql", "w").write(sql)
r = subprocess.run(["curl","-s","-X","POST","https://api.supabase.com/v1/projects/rbmeslzlbsolkxnvesqb/database/query","-H","Authorization: Bearer "+os.environ["SUPABASE_ACCESS_TOKEN"],"-H","Content-Type: application/json","--data",json.dumps({"query":sql})],capture_output=True,text=True).stdout
print(r[:500])
