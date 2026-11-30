# Live check for 013: two temp users (A, B) via admin API + magic-link sessions.
# A creates a public and a private collection and saves a sticker; checks what A, B and
# anon can read and do; cleans up (deleting users cascades their collections).
# Run: source ~/.config/stickerhunt_supabase.env && python3 supabase/tests/013_live_check.py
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
    email = "t013-%s-%s@example.invalid" % (tag, secrets.token_hex(3))
    uid = json.loads(req("POST", "/auth/v1/admin/users", S, body={"email": email, "email_confirm": True})[1])["id"]
    d = json.loads(req("POST", "/auth/v1/admin/generate_link", S, body={"type": "magiclink", "email": email})[1])
    jwt = json.loads(req("POST", "/auth/v1/verify", K, body={"type": "magiclink", "token_hash": d.get("hashed_token") or d["properties"]["hashed_token"]})[1])["access_token"]
    req("POST", "/rest/v1/profiles", S, body={"id": uid, "username": "t013" + tag})
    return uid, jwt

rpc = lambda name, tok, body: req("POST", "/rest/v1/rpc/" + name, K, tok, body)
res = []
def check(name, ok, info=""): res.append((name, ok, info))

sticker = json.loads(req("GET", "/rest/v1/stickers?select=id&order=id.desc&limit=1", K)[1])[0]["id"]
A = B = None
try:
    A = user("a"); B = user("b")
    st, b = rpc("create_collection", A[1], {"p_name": "Test public", "p_icon_emoji": "⚽"}); pub = json.loads(b) if st == 200 else None
    check("A creates public", st == 200, b[:80])
    st, b = rpc("create_collection", A[1], {"p_name": "Test private", "p_is_private": True}); prv = json.loads(b) if st == 200 else None
    check("A creates private", st == 200, b[:80])
    check("A saves sticker to public", rpc("save_sticker", A[1], {"p_collection_id": pub, "p_sticker_id": sticker})[0] in (200, 204))
    check("A saves sticker to private", rpc("save_sticker", A[1], {"p_collection_id": prv, "p_sticker_id": sticker})[0] in (200, 204))
    check("empty name rejected", rpc("create_collection", A[1], {"p_name": "  "})[0] >= 400)
    check("B cannot save into A's", rpc("save_sticker", B[1], {"p_collection_id": pub, "p_sticker_id": sticker})[0] >= 400)
    check("B cannot rename A's", rpc("update_collection", B[1], {"p_id": pub, "p_name": "hacked", "p_description": None, "p_icon_emoji": None, "p_icon_url": None, "p_is_private": False})[0] >= 400)
    check("partial update rejected", rpc("update_collection", A[1], {"p_id": prv, "p_name": "renamed"})[0] >= 400)
    check("foreign icon_url rejected", rpc("create_collection", A[1], {"p_name": "x", "p_icon_url": "https://evil.example/x.png"})[0] >= 400)
    check("B cannot delete A's", rpc("delete_collection", B[1], {"p_id": pub})[0] >= 400)
    check("B cannot act as A", rpc("create_collection", B[1], {"p_name": "x", "p_act_as": A[0]})[0] >= 400)
    check("anon cannot call RPC", rpc("create_collection", None, {"p_name": "x"})[0] >= 400)
    check("A cannot insert table directly", req("POST", "/rest/v1/collections", K, A[1], {"owner_id": A[0], "name": "x"})[0] >= 400)
    st, b = req("GET", "/rest/v1/collections?select=id,name&owner_id=eq.%s" % A[0], K)
    ids = [c["id"] for c in json.loads(b)] if st == 200 else []
    check("anon sees public only", pub in ids and prv not in ids, b[:80])
    st, b = req("GET", "/rest/v1/collection_items?select=collection_id&collection_id=in.(%s,%s)" % (pub, prv), K)
    cids = [i["collection_id"] for i in json.loads(b)] if st == 200 else []
    check("anon sees public items only", pub in cids and prv not in cids, b[:80])
    st, b = req("GET", "/rest/v1/collections?select=id&owner_id=eq.%s" % A[0], K, B[1])
    check("B sees A's public only", st == 200 and [c["id"] for c in json.loads(b)] == [pub], b[:80])
    st, b = req("GET", "/rest/v1/collections?select=id&owner_id=eq.%s" % A[0], K, A[1])
    check("A sees own private", st == 200 and prv in [c["id"] for c in json.loads(b)], b[:80])
    st, b = req("GET", "/rest/v1/stickers?select=id,collection_items(collection_id)&id=eq.%s" % sticker, K)
    check("embed via stickers hides private", st == 200 and prv not in [i["collection_id"] for row in json.loads(b) for i in row["collection_items"]] and pub in [i["collection_id"] for row in json.loads(b) for i in row["collection_items"]], b[:120])
    check("A unsaves", rpc("unsave_sticker", A[1], {"p_collection_id": pub, "p_sticker_id": sticker})[0] in (200, 204))
    check("A deletes private", rpc("delete_collection", A[1], {"p_id": prv})[0] in (200, 204))
finally:
    for u in (A, B):
        if u: req("DELETE", "/auth/v1/admin/users/" + u[0], S)
    left = req("GET", "/rest/v1/collections?select=id&name=like.Test*", S)[1]
    for n, ok, info in res: print("OK  " if ok else "FAIL", n, "" if ok else "| " + info)
    print(sum(r[1] for r in res), "/", len(res), "| collections left:", left)
