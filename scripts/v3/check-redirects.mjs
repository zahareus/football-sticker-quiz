// Launch gate (premortem 30.11): every vercel.json redirect target must answer 200 on the given deployment,
// otherwise a permanent (cached, unrevokable) 308 lands on a 404.  node scripts/v3/check-redirects.mjs https://<preview-url>
import { readFileSync } from 'fs';
const base = (process.argv[2] || '').replace(/\/$/, '');
// Protected Vercel previews: source ~/.config/stickerhunt_vercel.env first (automation bypass, project-scoped)
const headers = process.env.STICKERHUNT_VERCEL_BYPASS ? { 'x-vercel-protection-bypass': process.env.STICKERHUNT_VERCEL_BYPASS } : {};
if (!base) { console.error('usage: node scripts/v3/check-redirects.mjs <base url>'); process.exit(2); }
const { redirects } = JSON.parse(readFileSync(new URL('../../vercel.json', import.meta.url)));
let bad = 0;
for (const d of new Set(redirects.map(r => r.destination).filter(d => !d.includes(':')))) {
    const res = await fetch(base + d, { redirect: 'manual', headers }).catch(e => ({ status: e.message }));
    const ok = res.status === 200;
    if (!ok) bad++;
    console.log(`${ok ? '✓' : '✗'} ${res.status} ${d}`);
}
console.log(bad ? `${bad} redirect target(s) not 200 — do not merge` : 'all redirect targets answer 200');
process.exit(bad ? 1 : 0);
