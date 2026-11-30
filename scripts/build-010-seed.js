// Builds the data part of migration 010 (countries, cities, stickers.city_slug)
// using the SAME helpers the site generators use, so slugs match /cities/<slug>.html.
// Read-only against the DB. Usage:
//   source ~/.config/stickerhunt_supabase.env && node scripts/build-010-seed.js > /tmp/010-data.sql
// Safe to re-run (ON CONFLICT DO NOTHING): at 3.0 launch it adds new cities/countries and
// backfills city_slug for stickers uploaded after 010. City slugs are immutable; rename only `name`.
import { COUNTRY_NAMES, COUNTRY_FLAGS, getCountryCode, cityToSlug } from './seo-helpers.js';

const SB = 'https://rbmeslzlbsolkxnvesqb.supabase.co';
const KEY = process.env.STICKERHUNT_SB_SECRET;
if (!KEY) { console.error('source ~/.config/stickerhunt_supabase.env first'); process.exit(1); }

// location country names that the dictionary spells differently
const ALIASES = { 'czechia': 'CZE' };

async function all(path) {
  const out = [];
  for (let from = 0; ; from += 1000) {
    const r = await fetch(`${SB}/rest/v1/${path}`, { headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, Range: `${from}-${from + 999}` } });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status} ${await r.text()}`);
    const rows = await r.json();
    out.push(...rows);
    if (rows.length < 1000) return out;
  }
}
const q = v => v === null || v === undefined ? 'NULL' : `'${String(v).replace(/'/g, "''")}'`;

const clubs = await all('clubs?select=country');
const stickers = await all('stickers?select=location,latitude,longitude&location=not.is.null');

const countryCodes = new Set(clubs.map(c => c.country).filter(Boolean));
const cities = new Map(); // slug -> {name, country, lat[], lng[], locations:Set}
const problems = [];
for (const s of stickers) {
  const [cityRaw, ...rest] = s.location.split(',');
  const city = cityRaw.trim();
  const countryName = rest.join(',').trim();
  if (!city) continue;
  const slug = cityToSlug(city);
  const code = getCountryCode(countryName) || ALIASES[countryName.toLowerCase()] || null;
  if (!code) problems.push(`no country code for "${s.location}"`);
  else countryCodes.add(code);
  let c = cities.get(slug);
  if (!c) cities.set(slug, c = { name: city, country: code, lat: [], lng: [], locations: new Set() });
  if (c.country && code && c.country !== code) problems.push(`slug ${slug} in two countries: ${c.country}/${code}`);
  c.locations.add(s.location);
  if (s.latitude != null && s.longitude != null) { c.lat.push(s.latitude); c.lng.push(s.longitude); }
}
const avg = a => a.length ? +(a.reduce((x, y) => x + y, 0) / a.length).toFixed(5) : null;

const lines = [];
lines.push('-- countries (club countries ∪ countries of sticker locations)');
lines.push('INSERT INTO public.countries (code, name, flag) VALUES');
lines.push([...countryCodes].sort().map(code => {
  if (!COUNTRY_NAMES[code]) problems.push(`country ${code} missing in COUNTRY_NAMES (name falls back to code)`);
  return `  (${q(code)}, ${q(COUNTRY_NAMES[code] || code)}, ${q(COUNTRY_FLAGS[code] || null)})`;
}).join(',\n') + '\nON CONFLICT (code) DO NOTHING;');
lines.push('');
lines.push('-- cities (every city a sticker was found in; slug = cityToSlug, same as /cities/<slug>.html)');
lines.push('INSERT INTO public.cities (slug, name, country_code, lat, lng) VALUES');
lines.push([...cities.entries()].sort().map(([slug, c]) =>
  `  (${q(slug)}, ${q(c.name)}, ${q(c.country)}, ${avg(c.lat) ?? 'NULL'}, ${avg(c.lng) ?? 'NULL'})`).join(',\n') + '\nON CONFLICT (slug) DO NOTHING;');
lines.push('');
lines.push('-- stickers.city_slug from location (no triggers on stickers)');
lines.push('UPDATE public.stickers s SET city_slug = m.slug FROM (VALUES');
const pairs = [];
for (const [slug, c] of cities) for (const loc of c.locations) pairs.push(`  (${q(loc)}, ${q(slug)})`);
lines.push(pairs.sort().join(',\n'));
lines.push(') AS m(location, slug) WHERE s.location = m.location AND s.city_slug IS NULL;');

console.log(lines.join('\n'));
console.error(`countries: ${countryCodes.size}, cities: ${cities.size}, location strings: ${pairs.length}, stickers with location: ${stickers.length}`);
for (const p of [...new Set(problems)]) console.error('PROBLEM: ' + p);
