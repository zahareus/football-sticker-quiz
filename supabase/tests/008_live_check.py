# Live check for 008: temp user via admin API -> magic-link session -> first-login INSERT, nickname UPDATE,
# escalation attempts (expect 403), then deletes the user. Run: source ~/.config/stickerhunt_supabase.env && python3 this.py

import json, os, secrets, sys, urllib.request, urllib.error

SB = "https://rbmeslzlbsolkxnvesqb.supabase.co"
K = os.environ.get("STICKERHUNT_SB_PUBLISHABLE") or sys.exit("source ~/.config/stickerhunt_supabase.env first")
S = os.environ["STICKERHUNT_SB_SECRET"]

def req(method, path, key, token=None, body=None, prefer=None):
    h = {"apikey": key, "Authorization": "Bearer " + (token or key), "Content-Type": "application/json"}
    if prefer: h["Prefer"] = prefer
    r = urllib.request.Request(SB + path, method=method, headers=h, data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(r) as resp:
            return resp.status, resp.read().decode()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()

email = "t008-%s@example.invalid" % secrets.token_hex(4)
pw = "T" + secrets.token_hex(12) + "!"
st, b = req("POST", "/auth/v1/admin/users", S, body={"email": email, "password": pw, "email_confirm": True})
uid = json.loads(b)["id"]
try:
    st, b = req("POST", "/auth/v1/admin/generate_link", S, body={"type": "magiclink", "email": email})
    d = json.loads(b)
    th = d.get("hashed_token") or d.get("properties", {}).get("hashed_token")
    st, b = req("POST", "/auth/v1/verify", K, body={"type": "magiclink", "token_hash": th})
    jwt = json.loads(b).get("access_token") or sys.exit("no session: HTTP %s %s" % (st, b[:200]))
    rp = "return=representation"
    res = []
    st, b = req("POST", "/rest/v1/profiles?select=id,username", K, jwt, {"id": uid, "username": "t008", "updated_at": "2026-11-30T09:00:00Z"}, rp)
    res.append(("1 first-login INSERT works", st == 201, st, b))
    st, b = req("PATCH", "/rest/v1/profiles?id=eq.%s&select=username" % uid, K, jwt, {"username": "t008b", "updated_at": "2026-11-30T09:01:00Z"}, rp)
    res.append(("2 nickname UPDATE works", st == 200 and "t008b" in b, st, b))
    st, b = req("PATCH", "/rest/v1/profiles?id=eq.%s" % uid, K, jwt, {"can_upload": True, "can_edit": True}, rp)
    res.append(("3 escalation UPDATE rejected", st in (401, 403), st, b[:90]))
    st, b = req("POST", "/rest/v1/profiles", K, jwt, {"id": uid, "username": "x", "can_upload": True}, rp)
    res.append(("4 INSERT with can_upload rejected", st in (401, 403, 409), st, b[:90]))
    st, b = req("DELETE", "/rest/v1/profiles?id=eq.%s" % uid, K, jwt, None, rp)
    res.append(("5 DELETE own row rejected", st in (401, 403), st, b[:90]))
    st, b = req("GET", "/rest/v1/profiles?id=eq.%s&select=username,can_upload,can_edit" % uid, S)
    row = json.loads(b)[0]
    res.append(("6 flags still false in DB", row["can_upload"] is False and row["can_edit"] is False, st, b))
    for name, ok, st, b in res:
        print("OK  " if ok else "FAIL", name, "| HTTP", st, "|", b)
    print(sum(r[1] for r in res), "/", len(res))
finally:
    st, _ = req("DELETE", "/auth/v1/admin/users/" + uid, S)
    st2, b2 = req("GET", "/rest/v1/profiles?id=eq.%s&select=id" % uid, S)
    print("cleanup: user delete HTTP", st, "| profile left:", b2)
