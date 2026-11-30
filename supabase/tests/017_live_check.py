# Live check for 017: temp users A and B. B follows A -> A gets one new_follower link;
# unfollow/follow again within 7 days -> still one; visibility; mark read; cleanup.
# Run: source ~/.config/stickerhunt_supabase.env && python3 supabase/tests/017_live_check.py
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
    email = "t017-%s-%s@example.invalid" % (tag, secrets.token_hex(3))
    uid = json.loads(req("POST", "/auth/v1/admin/users", S, body={"email": email, "email_confirm": True})[1])["id"]
    d = json.loads(req("POST", "/auth/v1/admin/generate_link", S, body={"type": "magiclink", "email": email})[1])
    jwt = json.loads(req("POST", "/auth/v1/verify", K, body={"type": "magiclink", "token_hash": d.get("hashed_token") or d["properties"]["hashed_token"]})[1])["access_token"]
    req("POST", "/rest/v1/profiles", S, body={"id": uid, "username": "t017" + tag})
    return uid, jwt

rpc = lambda name, tok, body: req("POST", "/rest/v1/rpc/" + name, K, tok, body)
mine = lambda u: json.loads(req("GET", "/rest/v1/notifications?select=id,kind,target_type,target_key,read_at", K, u[1])[1])
res = []
def check(name, ok, info=""): res.append((name, ok, info))

A = B = None
try:
    A = user("a"); B = user("b")
    rpc("follow", B[1], {"p_type": "user", "p_key": A[0]})
    n = mine(A)
    check("A got one new_follower link to B", len(n) == 1 and n[0]["kind"] == "new_follower"
          and n[0]["target_type"] == "user" and n[0]["target_key"] == B[0], json.dumps(n)[:120])
    rpc("unfollow", B[1], {"p_type": "user", "p_key": A[0]})
    rpc("follow", B[1], {"p_type": "user", "p_key": A[0]})
    check("re-follow within 7 days: still one", len(mine(A)) == 1)
    rpc("follow", B[1], {"p_type": "club", "p_key": "797"})
    check("club follow notifies nobody", len(mine(A)) == 1 and mine(B) == [])
    check("B cannot see A's notifications", req("GET", "/rest/v1/notifications?select=id&user_id=eq.%s" % A[0], K, B[1])[1] == "[]")
    check("anon cannot read notifications", req("GET", "/rest/v1/notifications?select=id", K)[0] >= 400)
    check("A cannot insert directly", req("POST", "/rest/v1/notifications", K, A[1],
          {"user_id": A[0], "kind": "new_follower", "target_type": "user", "target_key": "x"})[0] >= 400)
    st, b = rpc("mark_notifications_read", A[1], {})
    check("no ids and no p_all changes nothing", st == 200 and b.strip() == "0" and mine(A)[0]["read_at"] is None, b)
    st, b = rpc("mark_notifications_read", B[1], {"p_all": True})
    check("B marking all read does not touch A's", st == 200 and b.strip() == "0" and mine(A)[0]["read_at"] is None, b)
    st, b = rpc("mark_notifications_read", A[1], {"p_ids": [mine(A)[0]["id"]]})
    check("A marks own as read", st == 200 and b.strip() == "1" and mine(A)[0]["read_at"] is not None, b)
    check("anon cannot mark read", rpc("mark_notifications_read", None, {})[0] >= 400)
finally:
    for u in (A, B):
        if u: req("DELETE", "/auth/v1/admin/users/" + u[0], S)
    left = req("GET", "/rest/v1/notifications?select=id&user_id=in.(%s)" % ",".join(u[0] for u in (A, B) if u), S)[1]
    res.append(("nothing left after cleanup", left.strip() == "[]", left))
    for n_, ok, info in res: print("OK  " if ok else "FAIL", n_, "" if ok else "| " + info)
    print(sum(r[1] for r in res), "/", len(res))
