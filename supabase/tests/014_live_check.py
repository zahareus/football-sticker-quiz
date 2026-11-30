# Live check for 014: temp users A and B. B follows a club, a country, a city, A,
# and A's public collection; checks visibility, validation, counts, mark_seen, and
# the cleanup when A makes the collection private. Deleting users cascades everything.
# Run: source ~/.config/stickerhunt_supabase.env && python3 supabase/tests/014_live_check.py
import json, os, secrets, sys, urllib.request, urllib.error

SB = "https://rbmeslzlbsolkxnvesqb.supabase.co"
K = os.environ.get("STICKERHUNT_SB_PUBLISHABLE") or sys.exit("source ~/.config/stickerhunt_supabase.env first")
S = os.environ["STICKERHUNT_SB_SECRET"]

def req(m, p, key, tok=None, body=None):
    h = {"apikey": key, "Authorization": "Bearer " + (tok or key), "Content-Type": "application/json"}
    r = urllib.request.Request(SB + p, method=m, headers=h, data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(r) as x: return x.status, x.read().decode()
    except urllib.error.HTTPError as e: return e.code, e.read().decode()

def user(tag):
    email = "t014-%s-%s@example.invalid" % (tag, secrets.token_hex(3))
    uid = json.loads(req("POST", "/auth/v1/admin/users", S, body={"email": email, "email_confirm": True})[1])["id"]
    d = json.loads(req("POST", "/auth/v1/admin/generate_link", S, body={"type": "magiclink", "email": email})[1])
    jwt = json.loads(req("POST", "/auth/v1/verify", K, body={"type": "magiclink", "token_hash": d.get("hashed_token") or d["properties"]["hashed_token"]})[1])["access_token"]
    req("POST", "/rest/v1/profiles", S, body={"id": uid, "username": "t014" + tag})
    return uid, jwt

rpc = lambda name, tok, body: req("POST", "/rest/v1/rpc/" + name, K, tok, body)
ok2 = lambda r: r[0] in (200, 204)
res = []
def check(name, ok, info=""): res.append((name, ok, info))

A = B = None
try:
    A = user("a"); B = user("b")
    coll = json.loads(rpc("create_collection", A[1], {"p_name": "T014 public"})[1])
    targets = [("club", "797"), ("country", "ESP"), ("city", "elche"), ("user", A[0]), ("collection", str(coll))]
    for t, k in targets:
        check("B follows %s" % t, ok2(rpc("follow", B[1], {"p_type": t, "p_key": k})))
    check("bad uuid -> clean error", rpc("follow", B[1], {"p_type": "user", "p_key": "a"*36})[0] == 404 or "cannot follow" in rpc("follow", B[1], {"p_type": "user", "p_key": "a"*36})[1])
    check("'0797' normalised (no duplicate)", ok2(rpc("follow", B[1], {"p_type": "club", "p_key": "0797"})))
    check("follow twice is harmless", ok2(rpc("follow", B[1], {"p_type": "club", "p_key": "797"})))
    check("unknown club rejected", rpc("follow", B[1], {"p_type": "club", "p_key": "999999999"})[0] >= 400)
    check("bad type rejected", rpc("follow", B[1], {"p_type": "sticker", "p_key": "1"})[0] >= 400)
    check("cannot follow self", rpc("follow", B[1], {"p_type": "user", "p_key": B[0]})[0] >= 400)
    check("anon cannot follow", rpc("follow", None, {"p_type": "club", "p_key": "797"})[0] >= 400)
    check("B cannot follow as A", rpc("follow", B[1], {"p_type": "club", "p_key": "797", "p_act_as": A[0]})[0] >= 400)
    st, b = req("GET", "/rest/v1/follows?select=target_type&follower_id=eq.%s" % B[0], K, B[1])
    check("B sees own 5 follows", st == 200 and len(json.loads(b)) == 5, b[:80])
    st, b = req("GET", "/rest/v1/follows?select=target_type&follower_id=eq.%s" % B[0], K)
    check("anon sees B's follow list (public)", st == 200 and len(json.loads(b)) == 5, b[:80])
    st, b = req("GET", "/rest/v1/follows?select=follower_id&target_type=eq.user&target_key=eq.%s" % A[0], K)
    check("anon sees A's followers list", st == 200 and [r["follower_id"] for r in json.loads(b)] == [B[0]], b[:80])
    check("anon cannot read last_seen_at", req("GET", "/rest/v1/follows?select=last_seen_at", K)[0] >= 400)
    check("A cannot read B's last_seen_at", req("GET", "/rest/v1/follows?select=last_seen_at", K, A[1])[0] >= 400)
    st, b = rpc("follower_count", None, {"p_type": "club", "p_key": "797"})
    check("club count counts B once", st == 200 and int(b) >= 1, b)
    st, b = rpc("follower_count", None, {"p_type": "user", "p_key": A[0]})
    check("public count of A's followers = 1", st == 200 and b.strip() == "1", b)
    mine = lambda: [r for r in json.loads(rpc("my_follows", B[1], {})[1]) if r["target_type"] == "city"][0]["last_seen_at"]
    before = mine()
    check("mark_seen", ok2(rpc("mark_seen", B[1], {"p_type": "city", "p_key": "elche"})))
    after = mine()
    check("last_seen_at moved", after > before, "%s -> %s" % (before, after))
    rpc("update_collection", A[1], {"p_id": coll, "p_name": "T014 public", "p_description": None, "p_icon_emoji": None, "p_icon_url": None, "p_is_private": True})
    st, b = req("GET", "/rest/v1/follows?select=target_type&target_type=eq.collection&follower_id=eq.%s" % B[0], K, B[1])
    check("collection made private -> B's follow removed", st == 200 and json.loads(b) == [], b[:80])
    check("cannot follow private collection", rpc("follow", B[1], {"p_type": "collection", "p_key": str(coll)})[0] >= 400)
    check("unfollow", ok2(rpc("unfollow", B[1], {"p_type": "club", "p_key": "797"})))
    st, b = req("GET", "/rest/v1/follows?select=target_type&follower_id=eq.%s" % B[0], K, B[1])
    check("B now has 3 follows", st == 200 and len(json.loads(b)) == 3, b[:80])
finally:
    for u in (A, B):
        if u: req("DELETE", "/auth/v1/admin/users/" + u[0], S)
    left = req("GET", "/rest/v1/follows?select=follower_id&follower_id=in.(%s)" % ",".join(u[0] for u in (A, B) if u), S)[1]
    for n, ok, info in res: print("OK  " if ok else "FAIL", n, "" if ok else "| " + info)
    print(sum(r[1] for r in res), "/", len(res), "| follows left:", left)
