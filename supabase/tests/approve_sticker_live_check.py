# Live check for the approve-sticker Edge Function. Commits real rows for a few seconds, so
# everything is removed in `finally` and the leftovers are checked at the end.
# A temporary owner is added to public.owners via the Management API and removed afterwards.
# Run: source ~/.config/stickerhunt_supabase.env && python3 supabase/tests/approve_sticker_live_check.py
import base64, json, os, secrets, sys, urllib.request, urllib.error

REF = "rbmeslzlbsolkxnvesqb"
SB = "https://%s.supabase.co" % REF
K = os.environ.get("STICKERHUNT_SB_PUBLISHABLE") or sys.exit("source ~/.config/stickerhunt_supabase.env first")
S = os.environ["STICKERHUNT_SB_SECRET"]
MGMT = os.environ["SUPABASE_ACCESS_TOKEN"]
FN = SB + "/functions/v1/approve-sticker"
# smallest valid JPEG (1x1)
JPEG = base64.b64decode("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP////////////////////////////////////////////////////////////////////////////////////8AAAsIAAEAAQEBEQD/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAA/AKp//9k=")

def http(m, url, headers, data=None):
    r = urllib.request.Request(url, method=m, headers=headers, data=data)
    try:
        with urllib.request.urlopen(r) as x: return x.status, x.read().decode(errors="replace")
    except urllib.error.HTTPError as e: return e.code, e.read().decode(errors="replace")

def rest(m, p, key, tok=None, body=None, extra=None):
    h = {"apikey": key, "Authorization": "Bearer " + (tok or key), "Content-Type": "application/json"}
    h.update(extra or {})
    return http(m, SB + p, h, json.dumps(body).encode() if body is not None else None)

def sql(q):
    return http("POST", "https://api.supabase.com/v1/projects/%s/database/query" % REF,
                {"Authorization": "Bearer " + MGMT, "Content-Type": "application/json"},
                json.dumps({"query": q}).encode())

def user(tag):
    email = "tapprove-%s-%s@example.invalid" % (tag, secrets.token_hex(3))
    uid = json.loads(rest("POST", "/auth/v1/admin/users", S, body={"email": email, "email_confirm": True})[1])["id"]
    d = json.loads(rest("POST", "/auth/v1/admin/generate_link", S, body={"type": "magiclink", "email": email})[1])
    jwt = json.loads(rest("POST", "/auth/v1/verify", K, body={"type": "magiclink",
          "token_hash": d.get("hashed_token") or d["properties"]["hashed_token"]})[1])["access_token"]
    rest("POST", "/rest/v1/profiles", S, body={"id": uid, "username": "tap" + tag})
    return uid, jwt

def call(tok, body):
    h = {"apikey": K, "Content-Type": "application/json"}
    if tok: h["Authorization"] = "Bearer " + tok
    st, b = http("POST", FN, h, json.dumps(body).encode())
    try: return st, json.loads(b)
    except ValueError: return st, b

def seed(author, club, name):
    path = "pending/%s/%s" % (author, name)
    st, b = http("POST", SB + "/storage/v1/object/stickers-pending/" + path,
                 {"apikey": S, "Authorization": "Bearer " + S, "Content-Type": "image/jpeg"}, JPEG)
    assert st == 200, (st, b)
    st, b = rest("POST", "/rest/v1/stickers", S, body={"club_id": club, "difficulty": 1, "status": "pending",
                 "approved_at": None, "author_id": author,
                 "image_url": SB + "/storage/v1/object/stickers-pending/" + path},
                 extra={"Prefer": "return=representation"})
    assert st == 201, (st, b)
    return json.loads(b)[0]["id"], path

res = []
def check(name, ok, info=""): res.append((name, bool(ok), info))

O = M = None; rows = []; objs_pending = []; objs_public = []
club = 797
try:
    O = user("o"); M = user("m")
    st, b = sql("insert into public.owners (user_id) values ('%s')" % O[0])
    assert st in (200, 201), b
    s1, p1 = seed(M[0], club, "t_a.jpg"); rows.append(s1); objs_pending.append(p1)
    s2, p2 = seed(M[0], club, "t_b.jpg"); rows.append(s2); objs_pending.append(p2)
    objs_public += ["club_%d/%d_t_a.jpg" % (club, s1), "club_%d/%d_t_b.jpg" % (club, s2)]

    st, _ = call(None, {"sticker_ids": [s1], "no_dispatch": True})
    check("no token -> 401", st == 401, st)
    st, _ = call(M[1], {"sticker_ids": [s1], "no_dispatch": True})
    check("member -> 403", st == 403, st)
    st, _ = call(K, {"sticker_ids": [s1], "no_dispatch": True})
    check("public key as token -> refused (401)", st == 401, st)
    st, b = call(O[1], {"sticker_ids": [], "no_dispatch": True})
    check("empty ids -> 400", st == 400, st)

    # s2 is rejected before the call: must be skipped, copy removed, status untouched
    sql("update public.stickers set status='rejected', reject_reason='t' where id=%d" % s2)
    st, b = call(O[1], {"sticker_ids": [s1, s2], "no_dispatch": True})
    check("owner approve -> 200", st == 200, b)
    check("s1 approved", isinstance(b, dict) and b.get("approved") == [s1], b)
    check("s2 skipped", isinstance(b, dict) and str(s2) in (b.get("skipped") or {}), b)
    check("dispatch skipped (test flag)", isinstance(b, dict) and b.get("dispatch") == "skipped", b)

    row = json.loads(rest("GET", "/rest/v1/stickers?id=eq.%d&select=status,image_url,reviewed_by,approved_at" % s1, S)[1])[0]
    check("s1 row approved with public url + reviewer",
          row["status"] == "approved" and "/object/public/stickers/club_%d/%d_t_a.jpg" % (club, s1) in row["image_url"]
          and row["reviewed_by"] == O[0] and row["approved_at"], row)
    check("s1 public image 200", http("GET", row["image_url"], {})[0] == 200)
    st, _ = http("POST", SB + "/storage/v1/object/list/stickers-pending",
                 {"apikey": S, "Authorization": "Bearer " + S, "Content-Type": "application/json"},
                 json.dumps({"prefix": "pending/%s/" % M[0]}).encode())
    left = json.loads(_)
    check("s1 pending original deleted, s2 original kept", [o["name"] for o in left] == ["t_b.jpg"], left)
    check("s2 public copy not created", http("GET", SB + "/storage/v1/object/public/stickers/" + objs_public[1], {})[0] != 200)
    row2 = json.loads(rest("GET", "/rest/v1/stickers?id=eq.%d&select=status" % s2, S)[1])[0]
    check("s2 still rejected", row2["status"] == "rejected", row2)
    n = json.loads(rest("GET", "/rest/v1/notifications?user_id=eq.%s&kind=eq.sticker_approved&select=target_key" % M[0], S)[1])
    check("author notified once", n == [{"target_key": str(s1)}], n)

    st, b = call(O[1], {"sticker_ids": [s1], "no_dispatch": True})
    check("second approve -> skipped", st == 200 and b.get("approved") == [] and str(s1) in b.get("skipped", {}), b)
finally:
    if rows: rest("DELETE", "/rest/v1/stickers?id=in.(%s)" % ",".join(map(str, rows)), S)
    # optimize-images may have made _web/_thumb variants while s1 was approved: remove every
    # object in the club folder whose name starts with a test sticker id
    for sid in rows:
        st, lst = http("POST", SB + "/storage/v1/object/list/stickers",
                       {"apikey": S, "Authorization": "Bearer " + S, "Content-Type": "application/json"},
                       json.dumps({"prefix": "club_%d/%d_" % (club, sid)}).encode())
        if st == 200:
            objs_public += ["club_%d/%s" % (club, o["name"]) for o in json.loads(lst)]
    for bucket, names in (("stickers-pending", objs_pending), ("stickers", sorted(set(objs_public)))):
        if names:
            http("DELETE", SB + "/storage/v1/object/" + bucket,
                 {"apikey": S, "Authorization": "Bearer " + S, "Content-Type": "application/json"},
                 json.dumps({"prefixes": names}).encode())
    if O: sql("delete from public.owners where user_id = '%s'" % O[0])
    for U in (O, M):
        if U: rest("DELETE", "/auth/v1/admin/users/" + U[0], S)
    st, b = sql("select (select count(*) from public.owners) owners,"
                " (select count(*) from public.stickers where image_url like '%%t_a.jpg' or image_url like '%%t_b.jpg') rows,"
                " (select count(*) from storage.objects where name like '%%t_a.jpg' or name like '%%t_b.jpg') objs")
    left = json.loads(b)[0] if st in (200, 201) else b
    check("nothing left (1 owner, 0 rows, 0 objects)", left == {"owners": 1, "rows": 0, "objs": 0}, left)
    if rows:
        st, lst = sql("select count(*) n from storage.objects where bucket_id='stickers' and (%s)"
                      % " or ".join("name like 'club_%d/%d\\_%%'" % (club, r) for r in rows))
        check("no variants left in stickers bucket", st in (200, 201) and json.loads(lst)[0]["n"] == 0, lst)
    print("test sticker ids:", rows, "(check no stickers/<id>.html commit appears)")

for name, ok, info in res: print(("PASS " if ok else "FAIL ") + name + ("  " + str(info)[:160] if not ok else ""))
print("%d/%d" % (sum(ok for _, ok, _ in res), len(res)))
sys.exit(0 if all(ok for _, ok, _ in res) else 1)
