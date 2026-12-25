/**
 * StickerHunt 3.0 page writer: fetch → scripts/v3/pages.js → files. The one render path for every page type (SPEC §4).
 * The old entry scripts (generate-single-sticker.js, regenerate-club-pages.js, …) keep their CLI and call these.
 * Queries are the ones scripts/v3/preview.js used for the parity run (row order feeds some picks); every stickers read
 * also filters status='approved' explicitly, so a key that bypasses RLS never leaks pending/rejected rows.
 * out: repo root for real runs, preview-v3/ for previews.
 */
import { writeFileSync, mkdirSync, existsSync, readFileSync, readdirSync, unlinkSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createSupabaseClient, fetchAllPaginated, cityToSlug } from '../seo-helpers.js';
import {
    renderStickerV3, renderContentPagesV3, renderClubPagesV3, renderCountryPagesV3, renderCountryClubsV3, renderCityPagesV3, renderHomeV3, renderIdentifyPagesV3,
    renderAppPagesV3, collectionsList, searchIndex, renderCollectionsPagesV3, parsePost,
} from './pages.js';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const sb = createSupabaseClient();
const wikiCache = () => JSON.parse(readFileSync(join(ROOT, 'scripts', 'wiki-cache.json'), 'utf-8')); // re-read: callers update it first
const ok = q => q.eq('status', 'approved');

async function all(q) { // page through PostgREST's 1000-row cap
    const out = [];
    for (let from = 0; ; from += 1000) {
        const { data, error } = await q().range(from, from + 999);
        if (error) throw error;
        out.push(...data); if (data.length < 1000) return out;
    }
}

function write(out, rel, html) {
    const f = join(out, rel);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, html, 'utf-8');
    console.log(`  ✓ ${rel} (${(Buffer.byteLength(html) / 1024).toFixed(1)} KB)`);
    return rel;
}

// A collection that shrank leaves pages past its new last one: delete them (they would serve stale content, not 404).
function writePages(out, pages, sub) {
    const written = pages.map(p => write(out, p.path, p.html));
    const dir = join(out, sub);
    if (existsSync(dir)) for (const f of readdirSync(dir)) {
        const n = parseInt(f);
        if (/^\d+\.html$/.test(f) && n > pages.length) { unlinkSync(join(dir, f)); console.log(`  ✗ removed stale ${sub}/${f}`); }
    }
    return written;
}

async function countryData(country) {
    const countryClubs = (await all(() => sb.from('clubs').select('id, name, country, city, icon_url').eq('country', country).order('id'))).map(previewIcon);
    const ids = countryClubs.map(c => c.id);
    const countryStickers = ids.length ? await all(() => ok(sb.from('stickers').select('id, club_id, image_url, location')).in('club_id', ids).order('id')) : [];
    return { countryClubs, countryStickers };
}

// Preview only: V3_PREVIEW_ICONS=<json {clubId: {icon_url}}> shows crests that are uploaded but not yet in clubs.icon_url
// (writing clubs fires the regeneration webhook on main, so the 50 Wikipedia crests are written at launch).
const PREVIEW_ICONS = process.env.V3_PREVIEW_ICONS ? JSON.parse(readFileSync(process.env.V3_PREVIEW_ICONS, 'utf-8')) : null;
function previewIcon(club) {
    if (PREVIEW_ICONS && club && !club.icon_url && PREVIEW_ICONS[club.id]) club.icon_url = PREVIEW_ICONS[club.id].icon_url;
    return club;
}

// "Hunted by": the sticker's author. Few distinct authors, so one lookup each per process.
const authors = new Map();
async function authorOf(sticker) {
    if (!sticker.author_id) return null;
    if (!authors.has(sticker.author_id)) {
        const { data, error } = await sb.from('profiles').select('id, display_name').eq('id', sticker.author_id).maybeSingle();
        if (error) throw error;
        authors.set(sticker.author_id, data);
    }
    return authors.get(sticker.author_id);
}

/** Sticker page. Returns the sticker row (null if it is not approved / gone) so callers can build related pages. */
export async function buildSticker(id, out = ROOT, { wiki = null } = {}) { // wiki: in-memory cache from the caller (STICKER_PAGE_ONLY does not save it)
    const { data: sticker, error } = await ok(sb.from('stickers').select('*, clubs(*)').eq('id', id)).maybeSingle();
    if (error) throw error;
    if (!sticker) { console.log(`  · sticker ${id}: not approved or gone, page not written`); return null; }
    const club = previewIcon(sticker.clubs);
    if (!club) { // club_id NULL: "Which club is this?"
        const unknownStickers = await all(() => ok(sb.from('stickers').select('id, club_id, image_url, location')).is('club_id', null).order('id'));
        write(out, `stickers/${id}.html`, renderStickerV3({ sticker, club: null, author: await authorOf(sticker), unknownStickers }));
        return sticker;
    }
    const clubStickers = await all(() => ok(sb.from('stickers').select('id, club_id, image_url, location')).eq('club_id', club.id).order('id'));
    const cityStickers = sticker.location ? await all(() => ok(sb.from('stickers').select('id, club_id, image_url, location')).eq('location', sticker.location).neq('id', id).order('id')) : [];
    const { countryClubs, countryStickers } = await countryData(club.country);
    const clubsById = new Map(countryClubs.map(c => [c.id, c]));
    const missing = [...new Set(cityStickers.map(s => s.club_id))].filter(c => c && !clubsById.has(c));
    if (missing.length) (await all(() => sb.from('clubs').select('id, name, country').in('id', missing))).forEach(c => clubsById.set(c.id, c));
    const cityPage = sticker.city_slug && existsSync(join(ROOT, 'cities', `${sticker.city_slug}.html`)) ? sticker.city_slug : null;
    write(out, `stickers/${id}.html`, renderStickerV3({ sticker, club, author: await authorOf(sticker), wiki: (wiki || wikiCache())[club.id], clubStickers, cityStickers, countryStickers, clubsById, cityPage }));
    return sticker;
}

export const allClubIds = async () => (await all(() => sb.from('clubs').select('id').order('id'))).map(c => c.id);

export async function buildClubs(ids, out = ROOT) {
    const wiki = wikiCache();
    for (const id of ids) {
        const { data: club, error } = await sb.from('clubs').select('*').eq('id', id).maybeSingle();
        if (error) throw error;
        previewIcon(club);
        if (!club) { console.log(`  · club ${id}: gone, skipped`); continue; }
        const stickers = await all(() => ok(sb.from('stickers').select('*')).eq('club_id', id).order('id'));
        writePages(out, renderClubPagesV3({ club, wiki: wiki[id], stickers, ...(await countryData(club.country)) }), `clubs/${id}`);
    }
}

// Countries: same queries as regenerate-country-pages.js (row order feeds its "best image" pick). codes: null = every country with clubs.
export async function buildCountries(codes = null, out = ROOT) {
    const clubs = await all(() => sb.from('clubs').select('*').order('name').order('id'));
    clubs.forEach(previewIcon);
    const stickers = await fetchAllPaginated(sb, 'stickers', 'id, club_id, image_url, rating, games, location', q => ok(q).order('id'));
    const counts = {}; stickers.forEach(s => { counts[s.club_id] = (counts[s.club_id] || 0) + 1; });
    const list = (codes || [...new Set(clubs.map(c => c.country.toUpperCase()))]).map(c => c.toUpperCase());
    // About text = countries.description (Wikipedia intro, 30.11); its source page is credited under it (CC BY-SA)
    const { data: rows, error: ce } = await sb.from('countries').select('code, description');
    if (ce) throw ce;
    const about = Object.fromEntries(rows.map(r => [r.code, r.description]));
    const sources = JSON.parse(readFileSync(join(ROOT, 'scripts', 'v3', 'country-wiki-sources.json'), 'utf-8'));
    for (const code of list) {
        const cc = clubs.filter(c => c.country.toUpperCase() === code), ids = new Set(cc.map(c => c.id));
        const ctx = { code, clubs: cc, stickers: stickers.filter(s => ids.has(s.club_id)), stickerCountsByClub: counts,
            about: about[code] || '', aboutSource: sources[code]?.url || '' };
        writePages(out, renderCountryPagesV3(ctx), `countries/${code}`);
        write(out, `countries/${code}/clubs.html`, renderCountryClubsV3(ctx));
    }
}

// Cities: same queries and grouping as generate-city-pages.js (first part of `location`; clubsMap in fetch order).
// names: null = every city with 2+ stickers (MIN_STICKERS_PER_CITY of generate-city-pages.js).
export async function buildCities(names = null, out = ROOT) {
    const stickers = await all(() => ok(sb.from('stickers').select('id, club_id, image_url, location, latitude, longitude, found')).not('location', 'is', null).order('id'));
    const clubsMap = {}; (await all(() => sb.from('clubs').select('id, name, country, city').order('id'))).forEach(c => { clubsMap[c.id] = c; });
    // Keys here are city names typed by members: no prototype, or a city called "constructor" finds Object's own
    const bare = o => Object.assign(Object.create(null), o);
    const cityWiki = bare(JSON.parse(readFileSync(join(ROOT, 'scripts', 'city-wiki-cache.json'), 'utf-8')));
    const counts = bare(); stickers.forEach(s => { const n = s.location.split(',')[0].trim(); if (n) counts[n] = (counts[n] || 0) + 1; });
    // coat of arms (cities.icon_url, Wikidata/Commons, 30.11) shown in the page head
    const rows = await all(() => sb.from('cities').select('slug, icon_url, description').order('slug'));
    const icons = bare(Object.fromEntries(rows.map(c => [c.slug, c.icon_url]))), descs = bare(Object.fromEntries(rows.map(c => [c.slug, c.description])));
    for (const name of names || Object.keys(counts).filter(n => counts[n] >= 2)) {
        const group = stickers.filter(s => s.location.split(',')[0].trim() === name);
        if (!group.length) { console.log(`  · city ${name}: no stickers, skipped`); continue; }
        const slug = cityToSlug(name);
        writePages(out, renderCityPagesV3({ name, slug, stickers: group, clubsMap, wiki: cityWiki[name], iconUrl: icons[slug] || null, description: descs[slug] || null }), `cities/${slug}`);
    }
}

export async function buildHome(out = ROOT) {
    const stickers = await all(() => ok(sb.from('stickers').select('id, club_id, image_url, location, found, latitude, longitude, clubs(name, country, icon_url)')).order('id'));
    if (!stickers.length) throw new Error('no stickers came back: the old homepage stays');
    const clubs = await all(() => sb.from('clubs').select('id').order('id'));
    const cityPages = new Set(readdirSync(join(ROOT, 'cities')).filter(f => f.endsWith('.html')).map(f => f.replace('.html', '')));
    const cityIcons = new Map((await all(() => sb.from('cities').select('slug, icon_url').order('slug'))).map(c => [c.slug, c.icon_url]));
    write(out, 'index.html', renderHomeV3({ stickers, clubs, cityPages, cityIcons, posts: BLOG_ON_HOME ? homePosts(stickers) : [] }));
}

// Blog on the home page (variant A, Victor 16.12.2026): posts go live on /blog/ first, the home block after. Turn on: true.
const BLOG_ON_HOME = true;
// Published posts whose page exists in blog/ (a post the blog run has not written yet is not linked), cover from the approved list.
function homePosts(stickers) {
    const dir = join(ROOT, 'content', 'blog'), byId = new Map(stickers.map(s => [s.id, s]));
    return (existsSync(dir) ? readdirSync(dir) : []).filter(f => f.endsWith('.md') && existsSync(join(ROOT, 'blog', f.replace(/\.md$/, '.html'))))
        .flatMap(f => { // a broken front matter skips that post; it must not stop the home page (the blog run fails loudly instead)
            try { return [{ slug: f.slice(0, -3), ...parsePost(readFileSync(join(dir, f), 'utf-8')) }]; } catch (e) { console.error(`⚠️ blog/${f}: ${e.message}`); return []; }
        })
        .filter(p => p.meta.draft !== 'true').map(p => ({ ...p, cover: byId.get(Number(p.meta.cover)) }));
}

export async function buildIdentify(out = ROOT) {
    const stickers = await all(() => ok(sb.from('stickers').select('id, club_id, image_url, location')).is('club_id', null).order('id'));
    writePages(out, renderIdentifyPagesV3({ stickers }), 'identify');
    // Every club-less sticker page carries "Also unidentified" (the other club-less stickers): a new one, or one that got
    // its club, changes that strip on all of them, and the dispatch only names the sticker itself. This runs on every
    // page run (--homepage-only step), so the strips follow /identify/.
    // ponytail: rebuilds all of them each run (~2 queries per sticker); diff against the previous list if they reach hundreds
    for (const s of stickers) { // one failed page must not stop the rest of the --homepage-only step (collections, sitemaps)
        try { await buildSticker(s.id, out); } catch (e) { console.error(`❌ sticker ${s.id} (Also unidentified): ${e.message}`); process.exitCode = 1; }
    }
}

export function buildAppPages(out = ROOT) {
    for (const p of renderAppPagesV3()) write(out, p.path, p.html);
    for (const p of renderContentPagesV3()) write(out, p.path, p.html); // about / terms / privacy (indexed)
}

// /collections/ + /search-index.json. Throws before writing anything when the fetch came back thin, so an empty read
// never overwrites the index (the GHA step is continue-on-error: the old files stay).
export async function buildCollections(out = ROOT) {
    const stickers = await all(() => ok(sb.from('stickers').select('id, club_id, image_url, location')).order('id'));
    const clubs = (await all(() => sb.from('clubs').select('id, name, country, icon_url').order('id'))).map(previewIcon);
    const cityRows = await all(() => sb.from('cities').select('slug, country_code, icon_url').order('slug'));
    const cityCountry = new Map(cityRows.map(c => [c.slug, (c.country_code || '').toUpperCase()]));
    const cityIcons = new Map(cityRows.map(c => [c.slug, c.icon_url]));
    const pagesIn = (dir, re) => new Set(readdirSync(join(ROOT, dir)).filter(f => re.test(f)).map(f => f.replace('.html', '')));
    const list = collectionsList({ stickers, clubs, cityCountry, countryPages: pagesIn('countries', /^[A-Z]{3}\.html$/), cityPages: pagesIn('cities', /\.html$/), cityIcons });
    if (list.length < 800) throw new Error(`buildCollections: only ${list.length} collections, nothing written`);
    write(out, 'search-index.json', searchIndex(list));
    const pages = renderCollectionsPagesV3({ list });
    writePages(out, pages, 'collections');
}
