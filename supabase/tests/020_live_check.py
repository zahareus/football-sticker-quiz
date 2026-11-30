# Live check for 020 (REST side): anon and a non-owner cannot submit. The owner path is tested by 020_owner_path.sql (rolled back, nothing persists).
# Run: source ~/.config/stickerhunt_supabase.env && python3 supabase/tests/020_live_check.py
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
    email = "t020-%s-%s@example.invalid" % (tag, secrets.token_hex(3))
    uid = json.loads(req("POST", "/auth/v1/admin/users", S, body={"email": email, "email_confirm": True})[1])["id"]
    d = json.loads(req("POST", "/auth/v1/admin/generate_link", S, body={"type": "magiclink", "email": email})[1])
    jwt = json.loads(req("POST", "/auth/v1/verify", K, body={"type": "magiclink", "token_hash": d.get("hashed_token") or d["properties"]["hashed_token"]})[1])["access_token"]
    req("POST", "/rest/v1/profiles", S, body={"id": uid, "username": "t020" + tag})
    return uid, jwt

rpc = lambda name, tok, body: req("POST", "/rest/v1/rpc/" + name, K, tok, body)
res = []
def check(name, ok, info=""): res.append((name, ok, info))
code = lambda r: (r[0], json.loads(r[1]).get("code") if r[1].startswith("{") else None)
URL = SB + "/storage/v1/object/public/stickers/t020/x.jpg"
before = json.loads(req("GET", "/rest/v1/stickers?select=id&order=id.desc&limit=1", S)[1])[0]["id"]
A = None
try:
    A = user("a")
    check("anon cannot submit", rpc("submit_sticker", None, {"p_club_id": 797, "p_image_url": URL, "p_difficulty": 1})[0] in (401, 403))
    check("non-owner gets 42501 (not open yet)", code(rpc("submit_sticker", A[1], {"p_club_id": 797, "p_image_url": URL, "p_difficulty": 1}))[1] == "42501")
finally:
    if A: req("DELETE", "/auth/v1/admin/users/" + A[0], S)
    after = json.loads(req("GET", "/rest/v1/stickers?select=id&order=id.desc&limit=1", S)[1])[0]["id"]
    check("no sticker created", after == before, "%s -> %s" % (before, after))

for n, ok, info in res: print(("PASS " if ok else "FAIL ") + n + ("  " + info if info and not ok else ""))
print("%d/%d" % (sum(ok for _, ok, _ in res), len(res)))
sys.exit(0 if all(ok for _, ok, _ in res) else 1)
