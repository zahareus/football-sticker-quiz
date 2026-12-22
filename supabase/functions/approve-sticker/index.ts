// approve-sticker: the owner approves pending stickers (SPEC.md §3 row 018, migration 018 header).
//
// Path contract (one place):
//   pending   image_url = <SB>/storage/v1/object/stickers-pending/pending/<author_id>/<file>   (private)
//   approved  image_url = <SB>/storage/v1/object/public/stickers/club_<club_id>/<id>_<file>   (public)
//   The sticker id in the public name makes a file already there mean only our own earlier attempt: it is overwritten.
//
// Order per sticker: copy pending -> public without the metadata (strip-metadata.ts), GET 200 on the public URL, then
//   UPDATE ... SET status='approved' ... WHERE id = $1 AND status = 'pending' RETURNING
//   0 rows / error -> re-read the row; delete the copy ONLY if the row does not point at it
//     (a parallel call may have approved it with this very file);
//   1 row -> delete the pending original, notify the author.
// Each sticker is isolated (try/catch); after the loop ONE repository_dispatch for every
// sticker approved in this call, always attempted (GitHub keeps one queued run per
// concurrency group). If the dispatch fails, the response lists those ids under
// pages_not_generated: reconcile-stickers only looks back 7 days, so the caller must
// re-send them to the supabase-functions-new-trigger-regeneration function.
//
// Auth: deployed with --no-verify-jwt; the caller's own token must make rpc/is_owner return
// true BEFORE the service key is used (verify_jwt alone would let any signed-in member in).
// Not here: social posting (none per sticker since 2026-12-21; the old n8n sticker-uploaded
// webhook is retired), HEIC (the upload pages accept JPEG only today).
//
// Body: { "sticker_ids": [1, 2], "clubs": { "1": { "club_id": 5 }, "2": { "new_name": "Abc FC", "new_country": "PRT" } },
//         a club-less sticker may also get { "unknown": true }: published to stickers/unknown/ for "Help identify" (041)
//         "no_dispatch": false }   (no_dispatch: tests only)
// clubs (037, optional, per sticker): give the pending sticker its club BEFORE the copy — an existing club, or a new
// one that rpc set_pending_sticker_club creates (advisory lock, same name+country → the existing club). A sticker
// with no club and no entry here is skipped ("no club"). New club ids come back in created_clubs; the club INSERT
// itself fires 004 (club page), the dispatch below adds the sticker.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";
import { stripMetadata } from "./strip-metadata.ts";

const SB = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const GITHUB_TOKEN = Deno.env.get("GITHUB_TOKEN")!;
const REPO = "zahareus/football-sticker-quiz";
const PENDING_PREFIX = `${SB}/storage/v1/object/stickers-pending/`;
const MAX_IDS = 10; // 10 x (download + upload + GET) of up to 15 MB stays well inside 150 s

const CORS = {
  "Access-Control-Allow-Origin": "https://stickerhunt.club",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  // 1. Owner check with the caller's own token (no service key yet).
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json(401, { error: "sign in" });
  const own = await fetch(`${SB}/rest/v1/rpc/is_owner`, {
    method: "POST",
    headers: { apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: "{}",
  });
  const ownText = (await own.text()).trim();
  if (own.status === 401) return json(401, { error: "sign in again" });
  if (!own.ok) return json(500, { error: "owner check failed", detail: ownText.slice(0, 200) });
  if (ownText !== "true") return json(403, { error: "owners only" });
  // PostgREST has just verified this same token, so reading its sub is safe.
  const reviewer = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub as string;

  let body: { sticker_ids?: unknown; clubs?: unknown; no_dispatch?: unknown };
  try { body = await req.json(); } catch { return json(400, { error: "bad json" }); }
  const ids = Array.isArray(body.sticker_ids) ? body.sticker_ids : [];
  if (ids.length === 0 || ids.length > MAX_IDS || !ids.every((x) => Number.isInteger(x) && x > 0)) {
    return json(400, { error: `sticker_ids: 1-${MAX_IDS} positive integers` });
  }

  const picks = (body.clubs && typeof body.clubs === "object" && !Array.isArray(body.clubs) ? body.clubs : {}) as
    Record<string, { club_id?: unknown; new_name?: unknown; new_country?: unknown; unknown?: unknown }>;
  for (const [k, v] of Object.entries(picks)) {
    // 041: { unknown: true } = publish with no club to "Help identify" (stickers/unknown/, /identify/)
    const okUnknown = v && v.unknown === true && v.club_id === undefined && v.new_name === undefined && v.new_country === undefined;
    const okExisting = v && Number.isInteger(v.club_id) && (v.club_id as number) > 0 && v.new_name === undefined;
    const okNew = v && v.club_id === undefined && typeof v.new_name === "string" && v.new_name.length <= 80
      && typeof v.new_country === "string" && /^[A-Z]{3}$/.test(v.new_country);
    if (!ids.includes(Number(k)) || !(okExisting || okNew || okUnknown)) {
      return json(400, { error: `clubs.${k}: { club_id }, { new_name, new_country } or { unknown: true } for one of sticker_ids` });
    }
  }

  const db = createClient(SB, SERVICE, { auth: { persistSession: false } });
  const approved: number[] = [], clubs = new Set<number>(), skipped: Record<number, string> = {};
  const created_clubs: Record<number, number> = {};

  for (const id of [...new Set(ids as number[])]) {
    try {
      const { data: s } = await db.from("stickers")
        .select("id, club_id, image_url, author_id, status").eq("id", id).maybeSingle();
      if (!s || s.status !== "pending") { skipped[id] = "not pending"; continue; }
      const pick = picks[String(id)];
      const unknown = pick?.unknown === true;
      if (unknown && s.club_id) { skipped[id] = "already has a club"; continue; }
      if (pick && !unknown) {  // 037: set the club first (the public path needs club_<id>)
        const { data: set, error: setErr } = await db.rpc("set_pending_sticker_club", pick.club_id !== undefined
          ? { p_sticker_id: id, p_club_id: pick.club_id }
          : { p_sticker_id: id, p_new_name: pick.new_name, p_new_country: pick.new_country });
        const row = Array.isArray(set) ? set[0] : set;
        if (setErr || !row?.out_club_id) { skipped[id] = "club: " + (setErr?.message || "not set"); continue; }
        s.club_id = row.out_club_id;
        if (row.out_created) created_clubs[id] = row.out_club_id;
      }
      if (!s.club_id && !unknown) { skipped[id] = "no club"; continue; }
      if (!s.image_url.startsWith(PENDING_PREFIX)) { skipped[id] = "image not in stickers-pending"; continue; }
      const src = decodeURIComponent(s.image_url.slice(PENDING_PREFIX.length));
      const file = src.split("/").pop()!;
      if (!s.author_id || !src.startsWith(`pending/${s.author_id}/`) || src.includes("..") || !/^[\w.\-]+$/.test(file)) {
        skipped[id] = "bad pending path"; continue;
      }
      const dst = unknown ? `unknown/${id}_${file}` : `club_${s.club_id}/${id}_${file}`;
      const publicUrl = `${SB}/storage/v1/object/public/stickers/${dst}`;
      const dropCopyUnlessUsed = async () => {
        const { data: now } = await db.from("stickers").select("image_url").eq("id", id).maybeSingle();
        if (now?.image_url !== publicUrl) await db.storage.from("stickers").remove([dst]);
      };

      // 2. copy pending -> public, without the metadata: the original can hold the exact GPS position of the author.
      //    A photo that cannot be cleaned throws here, before anything is public. upsert: never publish a file that was
      //    already there instead of the one cleaned now.
      const dl = await db.storage.from("stickers-pending").download(src);
      if (dl.error) { skipped[id] = "download: " + dl.error.message; continue; }
      const photo = new Blob([stripMetadata(new Uint8Array(await dl.data.arrayBuffer()))], { type: "image/jpeg" });
      const up = await db.storage.from("stickers").upload(dst, photo, { contentType: "image/jpeg", upsert: true });
      if (up.error) { skipped[id] = "upload: " + up.error.message; continue; }
      const head = await fetch(publicUrl);
      await head.body?.cancel();
      if (head.status !== 200) {
        await dropCopyUnlessUsed();
        skipped[id] = "public copy not readable: " + head.status; continue;
      }

      // 3. approve only if still pending
      const stamp = new Date().toISOString();
      const { data: upd, error: updErr } = await db.from("stickers")
        .update({ image_url: publicUrl, status: "approved", approved_at: stamp, reviewed_at: stamp, reviewed_by: reviewer,
                  ...(unknown ? { proposed_club_name: null, proposed_club_country: null } : {}) })
        .eq("id", id).eq("status", "pending").select("id");
      if (updErr || !upd || upd.length === 0) {
        await dropCopyUnlessUsed();
        skipped[id] = updErr ? "update: " + updErr.message : "no longer pending"; continue;
      }
      approved.push(id); if (s.club_id) clubs.add(s.club_id);

      // 4. clean up and notify (failures here do not undo the approval)
      const rm = await db.storage.from("stickers-pending").remove([src]);
      if (rm.error) console.error(`approve ${id}: pending original not removed: ${rm.error.message}`);
      const nt = await db.from("notifications").insert(
        { user_id: s.author_id, kind: "sticker_approved", target_type: "sticker", target_key: String(id) });
      if (nt.error) console.error(`approve ${id}: notification failed: ${nt.error.message}`);
    } catch (e) {
      skipped[id] = "error: " + (e instanceof Error ? e.message : String(e));
      console.error(`approve ${id}:`, e);
    }
  }

  // 5. one dispatch for everything approved in this call
  let dispatch = "skipped";
  let pages_not_generated: number[] = [];
  if (approved.length && body.no_dispatch !== true) {
    try {
      const r = await fetch(`https://api.github.com/repos/${REPO}/dispatches`, {
        method: "POST",
        headers: { Authorization: `token ${GITHUB_TOKEN}`, Accept: "application/vnd.github.v3+json",
                   "Content-Type": "application/json" },
        body: JSON.stringify({ event_type: "generate-sticker-pages",
          client_payload: { sticker_ids: approved.join(","), club_ids: [...clubs].join(",") } }),
      });
      dispatch = r.ok ? "sent" : `failed ${r.status}`;
    } catch (e) {
      dispatch = "failed: " + (e instanceof Error ? e.message : String(e));
    }
    if (dispatch !== "sent") {
      pages_not_generated = approved;
      console.error(`approve: dispatch ${dispatch}; pages not generated for ${approved.join(",")}`);
    }
  }
  return json(200, { approved, skipped, dispatch, pages_not_generated, created_clubs });
});
