// edit-city: the owner edits a city's description and icon on its page (Victor 01.12: "like clubs").
// Clubs rebuild through trigger 004 → n8n → GitHub; cities have no trigger, and the browser must not be the one that
// regenerates pages (022 rule, see change-club). So: update_city with the CALLER's token (the RPC checks is_owner,
// no service key here), then ONE repository_dispatch rebuild-city (.github/workflows/rebuild-city.yml).
// A failed dispatch is reported back (dispatch: "failed …") so the page can say the site was not updated.
//
// Deployed with --no-verify-jwt like change-club: PostgREST verifies the token on the RPC call.
// Body: { "slug": "antalya", "description": "…" | null, "icon_url": "https://…/stickers/icons/…" | null }
const SB = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const GITHUB_TOKEN = Deno.env.get("GITHUB_TOKEN")!;
const REPO = "zahareus/football-sticker-quiz";

const CORS = {
  "Access-Control-Allow-Origin": "https://stickerhunt.club",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const str = (x: unknown) => x == null || typeof x === "string";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/i.test(auth)) return json(401, { error: "sign in" });

  let b: { slug?: unknown; description?: unknown; icon_url?: unknown };
  try { b = await req.json(); } catch { return json(400, { error: "bad json" }); }
  if (typeof b.slug !== "string" || !/^[a-z0-9-]{1,80}$/.test(b.slug) || !str(b.description) || !str(b.icon_url)) {
    return json(400, { error: "slug: a-z0-9-; description, icon_url: string or null" });
  }

  // 1. the database change, as the caller (owners only, checked by the RPC)
  const r = await fetch(`${SB}/rest/v1/rpc/update_city`, {
    method: "POST",
    headers: { apikey: ANON, Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify({ p_slug: b.slug, p_description: b.description ?? null, p_icon_url: b.icon_url ?? null }),
  });
  const text = await r.text();
  if (!r.ok) {
    let e: { code?: string; message?: string } = {};
    try { e = JSON.parse(text); } catch { /* not json */ }
    return json(r.status === 401 ? 401 : r.status === 403 ? 403 : 400, { error: e.message || text.slice(0, 200), code: e.code });
  }
  const name = JSON.parse(text) as string;

  // 2. one dispatch: the city's pages + /collections/ and the search index (city icons show on collection cards)
  let dispatch = "sent";
  try {
    const d = await fetch(`https://api.github.com/repos/${REPO}/dispatches`, {
      method: "POST",
      headers: { Authorization: `token ${GITHUB_TOKEN}`, Accept: "application/vnd.github.v3+json", "Content-Type": "application/json" },
      body: JSON.stringify({ event_type: "rebuild-city", client_payload: { slug: b.slug, name } }),
    });
    if (!d.ok) dispatch = `failed ${d.status}`;
  } catch (e) {
    dispatch = "failed: " + (e instanceof Error ? e.message : String(e));
  }
  if (dispatch !== "sent") console.error(`edit-city ${b.slug}: dispatch ${dispatch}`);
  return json(200, { name, dispatch });
});
