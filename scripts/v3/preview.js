/**
 * Render v3 pages from live data into preview-v3/ (gitignored). Read-only: public anon key, no RPC writes.
 *   node scripts/v3/preview.js --clubs 12,34 --stickers 3736,4828
 */
import { writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync, unlinkSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createSupabaseClient, fetchAllPaginated, cityToSlug } from '../seo-helpers.js';
import { renderStickerV3, renderClubPagesV3, renderCountryPagesV3, renderCountryClubsV3, renderCityPagesV3, renderHomeV3 } from './pages.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT = join(ROOT, 'preview-v3');
const argS = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1].split(',').filter(Boolean) : []; };
const arg = k => argS(k).map(Number).filter(Boolean);
const sb = createSupabaseClient();
const wikiCache = JSON.parse(readFileSync(join(ROOT, 'scripts', 'wiki-cache.json'), 'utf-8'));

async function all(q) { // page through PostgREST's 1000-row cap
    const out = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await q().range(from, from + 999);
        if (error) throw error;
        out.push(...data); if (data.length < 1000) return out;
    }
}

async function countryData(country) {
    const countryClubs = await all(() => sb.from('clubs').select('id, name, country, city, icon_url').eq('country', country).order('id'));
    const ids = countryClubs.map(c => c.id);
    const countryStickers = ids.length ? await all(() => sb.from('stickers').select('id, club_id, image_url, location').in('club_id', ids).order('id')) : [];
    return { countryClubs, countryStickers };
}

function write(dir, id, html) {
    mkdirSync(join(OUT, dir), { recursive: true });
    writeFileSync(join(OUT, dir, `${id}.html`), html, 'utf-8');
    console.log(`  ✓ preview-v3/${dir}/${id}.html (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
}

for (const id of arg('--clubs')) {
    const { data: club, error } = await sb.from('clubs').select('*').eq('id', id).single();
    if (error) { console.error(`club ${id}: ${error.message}`); continue; }
    const stickers = await all(() => sb.from('stickers').select('*').eq('club_id', id).order('id'));
    writePages(renderClubPagesV3({ club, wiki: wikiCache[id], stickers, ...(await countryData(club.country)) }));
}

for (const id of arg('--stickers')) {
    const { data: sticker, error } = await sb.from('stickers').select('*, clubs(*)').eq('id', id).single();
    if (error) { console.error(`sticker ${id}: ${error.message}`); continue; }
    const club = sticker.clubs;
    const clubStickers = await all(() => sb.from('stickers').select('id, club_id, image_url, location').eq('club_id', club.id).order('id'));
    const cityStickers = sticker.location ? await all(() => sb.from('stickers').select('id, club_id, image_url, location').eq('location', sticker.location).neq('id', id).order('id')) : [];
    const { countryClubs, countryStickers } = await countryData(club.country);
    const clubsById = new Map(countryClubs.map(c => [c.id, c]));
    const missing = [...new Set(cityStickers.map(s => s.club_id))].filter(c => !clubsById.has(c));
    if (missing.length) (await all(() => sb.from('clubs').select('id, name, country').in('id', missing))).forEach(c => clubsById.set(c.id, c));
    const cityPage = sticker.city_slug && existsSync(join(ROOT, 'cities', `${sticker.city_slug}.html`)) ? sticker.city_slug : null;
    write('stickers', id, renderStickerV3({ sticker, club, wiki: wikiCache[club.id], clubStickers, cityStickers, countryStickers, clubsById, cityPage }));
}

// A collection that shrank leaves pages past its new last one: delete them (they would serve stale content, not 404).
function writePages(out) {
    for (const { path, html } of out) write(dirname(path), path.split('/').pop().replace('.html', ''), html);
    const sub = join(OUT, out[0].path.replace('.html', ''));
    if (existsSync(sub)) for (const f of readdirSync(sub)) if (parseInt(f) > out.length) { unlinkSync(join(sub, f)); console.log(`  ✗ removed stale ${f}`); }
}

// Countries: same queries as regenerate-country-pages.js (row order feeds its "best image" pick).
if (argS('--countries').length) {
    const { data: clubs } = await sb.from('clubs').select('*').order('name');
    const all = await fetchAllPaginated(sb, 'stickers', 'id, club_id, image_url, rating, games, location');
    const counts = {}; all.forEach(s => { counts[s.club_id] = (counts[s.club_id] || 0) + 1; });
    for (const code of argS('--countries').map(c => c.toUpperCase())) {
        const cc = clubs.filter(c => c.country.toUpperCase() === code), ids = new Set(cc.map(c => c.id));
        const ctx = { code, clubs: cc, stickers: all.filter(s => ids.has(s.club_id)), stickerCountsByClub: counts };
        writePages(renderCountryPagesV3(ctx));
        write(`countries/${code}`, 'clubs', renderCountryClubsV3(ctx));
    }
}

// Cities: same queries and grouping as generate-city-pages.js (first part of `location`; clubsMap in fetch order).
if (argS('--cities').length) {
    const stickers = await all(() => sb.from('stickers').select('id, club_id, image_url, location, latitude, longitude, found').not('location', 'is', null));
    const clubsMap = {}; (await all(() => sb.from('clubs').select('id, name, country, city'))).forEach(c => { clubsMap[c.id] = c; });
    const cityWiki = JSON.parse(readFileSync(join(ROOT, 'scripts', 'city-wiki-cache.json'), 'utf-8'));
    for (const name of argS('--cities')) {
        const group = stickers.filter(s => s.location.split(',')[0].trim() === name);
        writePages(renderCityPagesV3({ name, slug: cityToSlug(name), stickers: group, clubsMap, wiki: cityWiki[name] }));
    }
}

// Home: --home renders preview-v3/index.html from every approved sticker.
if (process.argv.includes('--home')) {
    const stickers = await all(() => sb.from('stickers').select('id, club_id, image_url, location, latitude, longitude, clubs(name, country)').order('id'));
    const clubs = await all(() => sb.from('clubs').select('id').order('id'));
    const cityPages = new Set(readdirSync(join(ROOT, 'cities')).filter(f => f.endsWith('.html')).map(f => f.replace('.html', '')));
    const html = renderHomeV3({ stickers, clubs, cityPages });
    mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, 'index.html'), html, 'utf-8');
    console.log(`  ✓ preview-v3/index.html (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
}
