// Creates the 21 virtual authors (VIRTUAL-AUTHORS.md) the way Edge Function create-virtual-author does,
// plus their avatars. Idempotent: rerun finishes whatever a previous run left half-done.
// Run: source ~/.config/stickerhunt_supabase.env && node scripts/v3/seed-virtual-authors.mjs scripts/v3/virtual-authors.json <png-dir> [--apply]
// <png-dir> holds <handle>.png (512x512, rendered from the choices on the approval page; not committed).
// Without --apply: checks and prints the plan, writes nothing.
import fs from "node:fs";

const SB = process.env.STICKERHUNT_SUPABASE_URL, KEY = process.env.STICKERHUNT_SB_SECRET, PAT = process.env.SUPABASE_ACCESS_TOKEN;
if (!SB || !KEY || !PAT) { console.error("source ~/.config/stickerhunt_supabase.env first"); process.exit(1); }
const REF = "rbmeslzlbsolkxnvesqb";
const [file, pngDir] = process.argv.slice(2), APPLY = process.argv.includes("--apply");
const H = { apikey: KEY, Authorization: `Bearer ${KEY}` };
const BAD_NAME = /[<>"\u0000-\u001f\u007f​-‏‪-‮⁠-⁩﻿]/; // same as the Edge Function
const BAN = "876000h";

async function sql(query) {
  const r = await fetch(`https://api.supabase.com/v1/projects/${REF}/database/query`, {
    method: "POST", headers: { Authorization: `Bearer ${PAT}`, "Content-Type": "application/json" }, body: JSON.stringify({ query }) });
  if (!r.ok) throw new Error(`sql ${r.status}: ${await r.text()}`);
  return r.json();
}
const lit = s => "'" + String(s).replace(/'/g, "''") + "'";
async function call(method, path, body, extra = {}) {
  const r = await fetch(SB + path, { method, headers: { ...H, ...(body !== undefined && !(body instanceof Buffer) ? { "Content-Type": "application/json" } : {}), ...extra },
    body: body === undefined ? undefined : body instanceof Buffer ? body : JSON.stringify(body) });
  const t = await r.text();
  if (!r.ok) throw new Error(`${method} ${path.split("?")[0]} ${r.status}: ${t.slice(0, 300)}`);
  return t ? JSON.parse(t) : null;
}

const authors = JSON.parse(fs.readFileSync(file, "utf8"));
// 1. validation (Edge Function rules + duplicates inside the list)
const codes = new Set((await sql("select code from public.countries")).map(r => r.code));
const errs = [];
const seen = new Set();
for (const a of authors) {
  if (a.name.length < 1 || a.name.length > 40 || BAD_NAME.test(a.name)) errs.push(`${a.handle}: name`);
  if (!/^[a-z0-9_]{2,30}$/.test(a.handle)) errs.push(`${a.handle}: handle format`);
  if (seen.has(a.handle)) errs.push(`${a.handle}: duplicate in list`); seen.add(a.handle);
  if (a.country && !codes.has(a.country)) errs.push(`${a.handle}: unknown country ${a.country}`);
  if (!fs.existsSync(`${pngDir}/${a.handle}.png`)) errs.push(`${a.handle}: no png`);
}
if (authors.length !== 21) errs.push(`expected 21 authors, got ${authors.length}`);
const [{ user_id: OWNER }] = await sql("select user_id from public.owners order by created_at limit 1");
const handles = authors.map(a => lit(a.handle)).join(",");
const taken = await sql(`select p.handle, p.id, (va.user_id is not null) virt from public.profiles p left join public.virtual_authors va on va.user_id=p.id where p.handle in (${handles})`);
for (const t of taken) if (!t.virt) errs.push(`${t.handle}: handle belongs to a real member`);
if (errs.length) { console.error("STOP:\n" + errs.join("\n")); process.exit(1); }

const emails = authors.map(a => lit(`v-${a.handle}@virtual.invalid`)).join(",");
const users = Object.fromEntries((await sql(`select email, id, banned_until from auth.users where email in (${emails})`)).map(u => [u.email, u]));
const profs = Object.fromEntries(taken.map(t => [t.handle, t]));
console.log(`owner ${OWNER.slice(0, 8)}…, existing: ${Object.keys(users).length} accounts, ${taken.length} profiles`);
if (!APPLY) { for (const a of authors) console.log(`plan #${a.slot} ${a.handle}: account ${users[`v-${a.handle}@virtual.invalid`] ? "exists" : "create"}, profile ${profs[a.handle] ? "exists" : "create"}`); console.log("dry run, nothing written"); process.exit(0); }

for (const a of authors) {
  const email = `v-${a.handle}@virtual.invalid`, path = `avatars/${a.handle}.png`;
  const avatarUrl = `${SB}/storage/v1/object/public/stickers/${path}`;
  // avatar: never overwrite (CDN would keep the old one); a new picture needs a new file name
  try { await call("POST", `/storage/v1/object/stickers/${path}`, fs.readFileSync(`${pngDir}/${a.handle}.png`), { "Content-Type": "image/png", "x-upsert": "false", "Cache-Control": "max-age=31536000" }); }
  catch (e) { if (!/409|Duplicate|already exists/i.test(e.message)) throw e; }
  // account
  let u = users[email];
  if (!u) {
    const c = await call("POST", "/auth/v1/admin/users", { email, email_confirm: true, ban_duration: BAN, user_metadata: { full_name: a.name }, app_metadata: { virtual: true } });
    u = { id: c.id };
  }
  const [{ banned_until }] = await sql(`select banned_until from auth.users where id=${lit(u.id)}`);
  if (!banned_until || new Date(banned_until) < new Date("2100-01-01")) {
    await call("PUT", `/auth/v1/admin/users/${u.id}`, { ban_duration: BAN });
    const [{ banned_until: b2 }] = await sql(`select banned_until from auth.users where id=${lit(u.id)}`);
    if (!b2 || new Date(b2) < new Date("2100-01-01")) throw new Error(`${a.handle}: ban not set`);
  }
  // profile + virtual_authors
  const p = profs[a.handle];
  if (p && p.id !== u.id) throw new Error(`${a.handle}: profile id differs from account id`);
  if (!p) await call("POST", "/rest/v1/profiles", { id: u.id, display_name: a.name, handle: a.handle, country: a.country, username: a.handle, avatar_url: avatarUrl }, { Prefer: "return=minimal" });
  else await call("PATCH", `/rest/v1/profiles?id=eq.${u.id}`, { avatar_url: avatarUrl }, { Prefer: "return=minimal" });
  await call("POST", "/rest/v1/virtual_authors?on_conflict=user_id", { user_id: u.id, created_by: OWNER }, { Prefer: "resolution=ignore-duplicates,return=minimal" });
  console.log(`ok #${a.slot} ${a.handle}`);
}

// reconciliation: 21 / 21 / 21, all banned, all with avatars that serve as PNG
const [r] = await sql(`select
  (select count(*) from auth.users where email like 'v-%@virtual.invalid') accounts,
  (select count(*) from auth.users where email like 'v-%@virtual.invalid' and banned_until > '2100-01-01') banned,
  (select count(*) from public.profiles p join public.virtual_authors v on v.user_id=p.id where p.avatar_url is not null) profiles_with_avatar,
  (select count(*) from public.virtual_authors) virtual_authors`);
console.log(JSON.stringify(r));
let bad = 0;
for (const a of authors) {
  const h = await fetch(`${SB}/storage/v1/object/public/stickers/avatars/${a.handle}.png`, { method: "HEAD" });
  if (h.status !== 200 || !/image\/png/.test(h.headers.get("content-type") || "")) { bad++; console.error(`avatar ${a.handle}: ${h.status} ${h.headers.get("content-type")}`); }
}
const ok = [r.accounts, r.banned, r.profiles_with_avatar, r.virtual_authors].every(n => Number(n) === 21) && !bad;
console.log(ok ? "RECONCILED 21/21/21, avatars 200 image/png" : "NOT RECONCILED");
process.exit(ok ? 0 : 1);
