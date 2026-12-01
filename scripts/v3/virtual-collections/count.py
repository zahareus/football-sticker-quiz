import json, os, subprocess, sys
sys.path.insert(0, "."); from plan import P
q = lambda sql: json.loads(subprocess.run(["curl","-s","-X","POST","https://api.supabase.com/v1/projects/rbmeslzlbsolkxnvesqb/database/query","-H","Authorization: Bearer "+os.environ["SUPABASE_ACCESS_TOKEN"],"-H","Content-Type: application/json","--data",json.dumps({"query":sql})],capture_output=True,text=True).stdout)
base = """with a as (select p.id from profiles p join virtual_authors va on va.user_id=p.id where p.display_name = %s),
s as (select s.id, regexp_replace(c.name, '^\\S+\\s+', '') club, c.country cc, btrim(split_part(coalesce(s.location,''), ',', 1)) city
      from stickers s join clubs c on c.id = s.club_id where s.status='approved' and s.author_id = (select id from a))"""
parts=[]
for i,(who,name,emo,desc,cond) in enumerate(P):
    lit="'"+who.replace("'","''")+"'"
    parts.append(f"select {i} i, (with a as (select p.id from profiles p join virtual_authors va on va.user_id=p.id where p.display_name = {lit}), s as (select s.id, regexp_replace(c.name, '^\\S+\\s+', '') club, c.country cc, btrim(split_part(coalesce(s.location,''), ',', 1)) city from stickers s join clubs c on c.id = s.club_id where s.status='approved' and s.author_id = (select id from a)) select count(*) from s where {cond}) n")
r=q(" union all ".join(parts))
if isinstance(r,dict): print(r); sys.exit()
for row in sorted(r,key=lambda x:x["i"]):
    w,n,e,d,c=P[row["i"]]; flag = "  <5!" if row["n"]<5 else ""
    print(f"{w:15} {e} {n:36} {row['n']:4}{flag}")
