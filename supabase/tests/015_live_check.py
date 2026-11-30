# Live check for 015: guards of guess/confirm_guess and table rights (no club-less
# stickers exist yet, so voting itself is tested with step B).
# Run: source ~/.config/stickerhunt_supabase.env && python3 supabase/tests/015_live_check.py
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
    email = "t015-%s-%s@example.invalid" % (tag, secrets.token_hex(3))
    uid = json.loads(req("POST", "/auth/v1/admin/users", S, body={"email": email, "email_confirm": True})[1])["id"]
    d = json.loads(req("POST", "/auth/v1/admin/generate_link", S, body={"type": "magiclink", "email": email})[1])
    jwt = json.loads(req("POST", "/auth/v1/verify", K, body={"type": "magiclink", "token_hash": d.get("hashed_token") or d["properties"]["hashed_token"]})[1])["access_token"]
    req("POST", "/rest/v1/profiles", S, body={"id": uid, "username": "t015" + tag})
    return uid, jwt

rpc = lambda name, tok, body: req("POST", "/rest/v1/rpc/" + name, K, tok, body)
res = []
def check(name, ok, info=""): res.append((name, ok, info))
code = lambda r: (r[0], json.loads(r[1]).get("code") if r[1].startswith("{") else None)

# No sticker has club_id NULL until the v3 templates, so only the guards are testable now.
sticker = json.loads(req("GET", "/rest/v1/stickers?select=id&order=id.desc&limit=1", K)[1])[0]["id"]
A = None
try:
    A = user("a")
    check("anon cannot call guess", rpc("guess", None, {"p_sticker_id": sticker, "p_club_id": 797})[0] in (401, 403))
    check("anon cannot call confirm_guess", rpc("confirm_guess", None, {"p_sticker_id": sticker, "p_name_key": "c797"})[0] in (401, 403))
    check("club AND new name rejected (22023)", code(rpc("guess", A[1], {"p_sticker_id": sticker, "p_club_id": 797, "p_new_club_name": "X FC"}))[1] == "22023")
    check("neither rejected (22023)", code(rpc("guess", A[1], {"p_sticker_id": sticker}))[1] == "22023")
    check("sticker that has a club rejected (P0002)", code(rpc("guess", A[1], {"p_sticker_id": sticker, "p_club_id": 797}))[1] == "P0002")
    check("confirm on someone else's sticker rejected (42501)", code(rpc("confirm_guess", A[1], {"p_sticker_id": sticker, "p_name_key": "c797"}))[1] == "42501")
    st, b = req("GET", "/rest/v1/guesses?select=*", K)
    check("anon reads guesses (empty table)", st == 200 and json.loads(b) == [], b[:80])
    check("anon cannot insert directly", req("POST", "/rest/v1/guesses", K, body={"sticker_id": sticker, "user_id": A[0], "club_id": 797})[0] in (401, 403))
    check("authenticated cannot insert directly", req("POST", "/rest/v1/guesses", K, A[1], body={"sticker_id": sticker, "user_id": A[0], "club_id": 797})[0] in (401, 403))
finally:
    if A: req("DELETE", "/auth/v1/admin/users/" + A[0], S)
    left = json.loads(req("GET", "/rest/v1/guesses?select=sticker_id", S)[1])
    check("nothing left behind", left == [], str(left)[:80])

for n, ok, info in res: print(("PASS " if ok else "FAIL ") + n + ("  " + info if info and not ok else ""))
print("%d/%d" % (sum(ok for _, ok, _ in res), len(res)))
sys.exit(0 if all(ok for _, ok, _ in res) else 1)
