// change-club: the owner moves an approved sticker to another club, from a report (SPEC §5 "Адмінка", 022 header).
// 022 rule: the browser must not be the one that regenerates pages (a closed tab would leave the DB on the new club
// and the site on the old one). Here: change_sticker_club with the CALLER's token (the RPC checks is_owner itself,
// so no service key is used at all), then ONE repository_dispatch for the sticker + old and new club pages.
// A failed dispatch is reported back (pages_not_generated) so the admin page can say so.
//
// Deployed with --no-verify-jwt like approve-sticker: PostgREST verifies the token on the RPC call.
// Body: { "sticker_id": 1, "club_id": 2, "report_id": 3 | null }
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
const id = (x: unknown) => Number.isInteger(x) && (x as number) > 0;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });
  const auth = req.headers.get("Authorization") || "";
  if (!/^Bearer\s+\S+/i.test(auth)) return json(401, { error: "sign in" });

  let b: { sticker_id?: unknown; club_id?: unknown; report_id?: unknown };
  try { b = await req.json(); } catch { return json(400, { error: "bad json" }); }
  if (!id(b.sticker_id) || !id(b.club_id) || !(b.report_id == null || id(b.report_id))) {
    return json(400, { error: "sticker_id, club_id: positive integers; report_id: positive integer or null" });
  }

  // 1. the database change, as the caller (owners only, checked by the RPC)
  const r = await fetch(`${SB}/rest/v1/rpc/change_sticker_club`, {
    method: "POST",
    headers: { apikey: ANON, Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify({ p_sticker_id: b.sticker_id, p_club_id: b.club_id, p_report_id: b.report_id ?? null }),
  });
  const text = await r.text();
  if (!r.ok) {
    let e: { code?: string; message?: string } = {};
    try { e = JSON.parse(text); } catch { /* not json */ }
    return json(r.status === 401 ? 401 : r.status === 403 ? 403 : 400, { error: e.message || text.slice(0, 200), code: e.code });
  }
  const oldClub = text.trim() === "null" ? null : Number(text); // 041: a "Help identify" sticker had no club

  // 2. one dispatch: the sticker page, both clubs (+ their countries) and the homepage set
  let dispatch = "sent";
  try {
    const d = await fetch(`https://api.github.com/repos/${REPO}/dispatches`, {
      method: "POST",
      headers: { Authorization: `token ${GITHUB_TOKEN}`, Accept: "application/vnd.github.v3+json", "Content-Type": "application/json" },
      body: JSON.stringify({ event_type: "generate-sticker-pages",
        client_payload: { sticker_ids: String(b.sticker_id), club_ids: oldClub ? `${oldClub},${b.club_id}` : String(b.club_id) } }),
    });
    if (!d.ok) dispatch = `failed ${d.status}`;
  } catch (e) {
    dispatch = "failed: " + (e instanceof Error ? e.message : String(e));
  }
  if (dispatch !== "sent") console.error(`change-club ${b.sticker_id}: dispatch ${dispatch}`);
  return json(200, { old_club_id: oldClub, dispatch, pages_not_generated: dispatch === "sent" ? [] : [b.sticker_id] });
});
