// create-virtual-author: the owner creates a virtual author (VIRTUAL-AUTHORS.md §2, SPEC Р4).
// A virtual author is a row in auth.users that can never sign in: technical address v-<handle>@virtual.invalid
// (undeliverable), no password, no identities, and BANNED for 100 years (a banned user gets no session and no
// refresh). profiles row + virtual_authors row follow; current_actor (009) then lets ONLY owners act as it.
// Rejected on purpose: issuing sessions for these accounts (a bug there hands any account to anyone).
//
// Auth: deployed with --no-verify-jwt; the caller's own token must make rpc/is_owner return true BEFORE the
// service key is used (same pattern as approve-sticker). Any step failing after createUser deletes that user.
// Body: { "display_name": "Lisbon Walker", "handle": "lisbon_walker", "country": "PRT" | null }
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const SB = Deno.env.get("SUPABASE_URL")!;
const ANON = Deno.env.get("SUPABASE_ANON_KEY")!;
const SERVICE = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const CORS = {
  "Access-Control-Allow-Origin": "https://stickerhunt.club",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
// same rule as update_profile (024): 1-40 chars, no markup, control or invisible/bidi characters
const BAD_NAME = /[<>"\u0000-\u001f\u007f​-‏‪-‮⁠-⁩﻿]/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json(405, { error: "POST only" });

  // 1. owner check with the caller's own token (no service key yet)
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return json(401, { error: "sign in" });
  const own = await fetch(`${SB}/rest/v1/rpc/is_owner`, {
    method: "POST", headers: { apikey: ANON, Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: "{}",
  });
  const ownText = (await own.text()).trim();
  if (own.status === 401) return json(401, { error: "sign in again" });
  if (!own.ok) return json(500, { error: "owner check failed" });
  if (ownText !== "true") return json(403, { error: "owners only" });
  const owner = JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).sub as string; // verified by PostgREST above

  // 2. input
  let b: { display_name?: unknown; handle?: unknown; country?: unknown };
  try { b = await req.json(); } catch { return json(400, { error: "bad json" }); }
  const name = typeof b.display_name === "string" ? b.display_name.trim() : "";
  const handle = typeof b.handle === "string" ? b.handle.trim().toLowerCase() : "";
  const country = typeof b.country === "string" && b.country.trim() ? b.country.trim().toUpperCase() : null;
  if (name.length < 1 || name.length > 40 || BAD_NAME.test(name)) return json(400, { error: "name: 1-40 characters" });
  if (!/^[a-z0-9_]{2,30}$/.test(handle)) return json(400, { error: "handle: 2-30 of a-z, 0-9, _" });

  const db = createClient(SB, SERVICE, { auth: { persistSession: false } });
  if (country) {
    const { data } = await db.from("countries").select("code").eq("code", country).maybeSingle();
    if (!data) return json(400, { error: "unknown country" });
  }
  const { data: taken } = await db.from("profiles").select("id").eq("handle", handle).maybeSingle();
  if (taken) return json(409, { error: "this handle is taken" });

  // 3. the account that can never sign in
  const { data: created, error: ce } = await db.auth.admin.createUser({
    email: `v-${handle}@virtual.invalid`, email_confirm: true, ban_duration: "876000h",
    user_metadata: { full_name: name }, app_metadata: { virtual: true },
  });
  if (ce || !created?.user) {
    const dup = /already|registered|exists/i.test(ce?.message || "");
    return json(dup ? 409 : 400, { error: dup ? "this handle is taken" : "account: " + (ce?.message || "not created") });
  }
  const id = created.user.id;

  // 4. profile + virtual_authors; on any failure remove the account (profiles cascades from auth.users)
  const p = await db.from("profiles").insert({ id, display_name: name, handle, country, username: handle });
  const v = p.error ? null : await db.from("virtual_authors").insert({ user_id: id, created_by: owner });
  const fail = p.error || v?.error;
  if (fail) {
    const del = await db.auth.admin.deleteUser(id); // profiles_id_fkey is ON DELETE CASCADE
    if (del.error) {
      console.error(`create-virtual-author: orphan auth user ${id} not deleted: ${del.error.message}`);
      return json(500, { error: `not saved, and account ${id} was left behind: delete it in Supabase Auth` });
    }
    const dup = /duplicate|unique/i.test(fail.message);
    return json(dup ? 409 : 500, { error: dup ? "this handle is taken" : "not saved: " + fail.message });
  }
  return json(200, { id, display_name: name, handle, country });
});
