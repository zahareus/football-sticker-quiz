# Live check for 016: temp users A and B report a sticker; checks validation, the
# one-per-person rule, visibility, and cleanup (deleting users cascades their reports).
# Run: source ~/.config/stickerhunt_supabase.env && python3 supabase/tests/016_live_check.py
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
    email = "t016-%s-%s@example.invalid" % (tag, secrets.token_hex(3))
    uid = json.loads(req("POST", "/auth/v1/admin/users", S, body={"email": email, "email_confirm": True})[1])["id"]
    d = json.loads(req("POST", "/auth/v1/admin/generate_link", S, body={"type": "magiclink", "email": email})[1])
    jwt = json.loads(req("POST", "/auth/v1/verify", K, body={"type": "magiclink", "token_hash": d.get("hashed_token") or d["properties"]["hashed_token"]})[1])["access_token"]
    req("POST", "/rest/v1/profiles", S, body={"id": uid, "username": "t016" + tag})
    return uid, jwt

rpc = lambda name, tok, body: req("POST", "/rest/v1/rpc/" + name, K, tok, body)
res = []
def check(name, ok, info=""): res.append((name, ok, info))

ids = [r["id"] for r in json.loads(req("GET", "/rest/v1/stickers?select=id&order=id.desc&limit=3", K)[1])]  # anon: approved only
sticker, s2, s3 = ids
code = lambda r: (r[0], json.loads(r[1]).get("code") if r[1].startswith("{") else None)
A = B = None
try:
    A = user("a"); B = user("b")
    st, b = rpc("report_sticker", A[1], {"p_sticker_id": sticker, "p_reason": "wrong_club", "p_suggested_club_id": 797, "p_comment": " test "})
    check("A reports with suggested club", st == 200, b[:80])
    check("A cannot report same sticker twice (23505)", code(rpc("report_sticker", A[1], {"p_sticker_id": sticker, "p_reason": "other"}))[1] == "23505")
    check("B reports the same sticker", rpc("report_sticker", B[1], {"p_sticker_id": sticker, "p_reason": "duplicate"})[0] == 200)
    check("bad reason rejected (23514)", code(rpc("report_sticker", A[1], {"p_sticker_id": s2, "p_reason": "spam"}))[1] == "23514")
    check("unknown sticker rejected (P0002)", code(rpc("report_sticker", A[1], {"p_sticker_id": 999999999, "p_reason": "other"}))[1] == "P0002")
    r = rpc("report_sticker", A[1], {"p_sticker_id": s2, "p_reason": "wrong_club", "p_suggested_club_id": 999999999})
    check("unknown club rejected (club not found)", code(r)[1] == "P0002" and "club not found" in r[1], r[1][:80])
    check("anon cannot report", rpc("report_sticker", None, {"p_sticker_id": sticker, "p_reason": "other"})[0] >= 400)
    check("B cannot report as A (42501)", code(rpc("report_sticker", B[1], {"p_sticker_id": s3, "p_reason": "other", "p_act_as": A[0]}))[1] == "42501")
    st, b = req("GET", "/rest/v1/reports?select=user_id,reason,comment", K, A[1])
    rows = json.loads(b) if st == 200 else []
    check("A sees only own report", st == 200 and len(rows) == 1 and rows[0]["user_id"] == A[0] and rows[0]["comment"] == "test", b[:100])
    check("anon cannot read reports", req("GET", "/rest/v1/reports?select=id", K)[0] >= 400)
    check("A cannot insert directly", req("POST", "/rest/v1/reports", K, A[1], {"sticker_id": sticker, "user_id": A[0], "reason": "other"})[0] >= 400)
finally:
    for u in (A, B):
        if u: req("DELETE", "/auth/v1/admin/users/" + u[0], S)
    left = req("GET", "/rest/v1/reports?select=id&user_id=in.(%s)" % ",".join(u[0] for u in (A, B) if u), S)[1]
    for n, ok, info in res: print("OK  " if ok else "FAIL", n, "" if ok else "| " + info)
    res.append(("nothing left after cleanup", left.strip() == "[]", left))
    for n, ok, info in res[-1:]: print("OK  " if ok else "FAIL", n, "" if ok else "| " + info)
    print(sum(r[1] for r in res), "/", len(res))
