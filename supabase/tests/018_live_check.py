# Live check for 018 (REST side): anon and a non-owner are refused by every admin RPC; the owner path is tested by 018_owner_path.sql (rolled back).
# Run: source ~/.config/stickerhunt_supabase.env && python3 supabase/tests/018_live_check.py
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
    email = "t018-%s-%s@example.invalid" % (tag, secrets.token_hex(3))
    uid = json.loads(req("POST", "/auth/v1/admin/users", S, body={"email": email, "email_confirm": True})[1])["id"]
    d = json.loads(req("POST", "/auth/v1/admin/generate_link", S, body={"type": "magiclink", "email": email})[1])
    jwt = json.loads(req("POST", "/auth/v1/verify", K, body={"type": "magiclink", "token_hash": d.get("hashed_token") or d["properties"]["hashed_token"]})[1])["access_token"]
    req("POST", "/rest/v1/profiles", S, body={"id": uid, "username": "t018" + tag})
    return uid, jwt

rpc = lambda name, tok, body: req("POST", "/rest/v1/rpc/" + name, K, tok, body)
res = []
def check(name, ok, info=""): res.append((name, ok, info))
code = lambda r: (r[0], json.loads(r[1]).get("code") if r[1].startswith("{") else None)
calls = [("admin_queue", {}), ("admin_reports", {}), ("admin_guesses", {"p_sticker_id": 1}),
         ("reject_sticker", {"p_sticker_id": 1, "p_reason": "x"}),
         ("resolve_report", {"p_report_id": 1, "p_status": "dismissed"}),
         ("hide_guess", {"p_sticker_id": 1, "p_user_id": "00000000-0000-0000-0000-000000000000"})]
A = None
try:
    A = user("a")
    for name, body in calls:
        check("anon refused: " + name, rpc(name, None, body)[0] in (401, 403, 404))
        check("non-owner 42501: " + name, code(rpc(name, A[1], body))[1] == "42501")
    st, b = rpc("is_owner", A[1], {})
    check("is_owner false for a member", st == 200 and b.strip() == "false", b[:40])
finally:
    if A: req("DELETE", "/auth/v1/admin/users/" + A[0], S)

for n, ok, info in res: print(("PASS " if ok else "FAIL ") + n + ("  " + info if info and not ok else ""))
print("%d/%d" % (sum(ok for _, ok, _ in res), len(res)))
sys.exit(0 if all(ok for _, ok, _ in res) else 1)
