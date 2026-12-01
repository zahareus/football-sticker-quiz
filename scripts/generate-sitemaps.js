#!/usr/bin/env node

/**
 * Generate all sitemaps from current Supabase state.
 *
 * Output:
 *   sitemap.xml             — index referencing all sub-sitemaps (with lastmod)
 *   sitemap-main.xml        — static pages + countries + clubs
 *   sitemap-cities.xml      — generated city pages (mirrors filesystem)
 *   sitemap-stickers-N.xml  — sticker pages, dynamic chunking 1000/file
 *
 * Source of truth: Supabase + filesystem (cities/*.html).
 * Replaces the buggy hardcoded generateSitemaps() inside generate-static-pages.js
 * (kept there for backward compatibility but NOT called separately).
 *
 * Usage: node generate-sitemaps.js
 */

import { writeFileSync, readdirSync, readFileSync, existsSync, unlinkSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

import { createSupabaseClient, cityToSlug, getDetailImageUrl, toLocalImgAbs, stripEmoji, getCountryName, isNoindexedStickerId } from './seo-helpers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = join(__dirname, '..');

const BASE_URL = 'https://stickerhunt.club';
const STICKERS_PER_FILE = 1000;

const supabase = createSupabaseClient();

async function fetchAll(table, select, order, filter = q => q) {
    const PAGE = 1000;
    const out = [];
    let offset = 0;
    while (true) {
        const { data, error } = await filter(supabase
            .from(table)
            .select(select))
            .order(order, { ascending: true })
            .range(offset, offset + PAGE - 1);
        if (error) throw new Error(`${table}: ${error.message}`);
        if (!data || data.length === 0) break;
        out.push(...data);
        if (data.length < PAGE) break;
        offset += PAGE;
    }
    return out;
}

function xmlOpen(withImageNs = false) {
    const imageNs = withImageNs ? ' xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"' : '';
    return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${imageNs}>\n`;
}

function xmlEsc(s) {
    if (s == null) return '';
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

// <image:image> extension inside sticker sitemaps — Google Image Search uses
// these as the primary discovery signal. Image URLs go through the site's own
// /img/ proxy (toLocalImgAbs), not the raw Supabase host.
function imageBlock(sticker, club) {
    const imgAbs = toLocalImgAbs(getDetailImageUrl(sticker.image_url));
    if (!imgAbs) return '';
    const clubName = club ? stripEmoji(club.name) : '';
    const countryName = club ? getCountryName(club.country) : '';
    // location is the FIND place with its own country — never pair the find
    // city with the CLUB's country ("Prague, Japan" bug).
    const findLoc = sticker.location ? sticker.location.trim() : '';
    const title = club ? `${clubName} football sticker #${sticker.id}${countryName ? ' — ' + countryName : ''}` : `Unidentified football sticker #${sticker.id}`;
    const caption = `${club ? clubName : 'Unidentified'} football fan sticker${findLoc ? ', found in ' + findLoc : (countryName ? ', ' + countryName : '')}.`;
    const geoLoc = findLoc || '';
    let x = `<image:image><image:loc>${xmlEsc(imgAbs)}</image:loc>`;
    x += `<image:title>${xmlEsc(title)}</image:title>`;
    x += `<image:caption>${xmlEsc(caption)}</image:caption>`;
    if (geoLoc) x += `<image:geo_location>${xmlEsc(geoLoc)}</image:geo_location>`;
    x += `<image:license>https://stickerhunt.club/terms.html</image:license>`;
    x += `</image:image>`;
    return x;
}

function urlEntry(loc, lastmod, changefreq, priority) {
    return `<url><loc>${loc}</loc><lastmod>${lastmod}</lastmod><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>\n`;
}

/**
 * Build a loc -> lastmod map from already-committed sitemap files.
 *
 * Why: stamping lastmod=today on every URL each run poisons Google's crawl
 * budget — frequent full regenerations made the whole sitemap claim "everything
 * changed today" daily, so Google stopped trusting lastmod and throttled crawl
 * (visibility collapse mid-May 2026). We instead preserve each URL's existing
 * lastmod and only stamp `today` on genuinely NEW urls. File mtimes are useless
 * here because CI checkout resets them, so we read the committed XML, not the FS.
 */
function loadExistingLastmods(projectRoot) {
    const map = new Map();
    let files = [];
    try {
        files = readdirSync(projectRoot).filter(f => /^sitemap-.*\.xml$/.test(f));
    } catch {}
    const re = /<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g;
    for (const f of files) {
        const path = join(projectRoot, f);
        if (!existsSync(path)) continue;
        const xml = readFileSync(path, 'utf-8');
        let m;
        while ((m = re.exec(xml)) !== null) map.set(m[1], m[2]);
    }
    return map;
}

async function main() {
    const today = new Date().toISOString().split('T')[0];
    // Force a fresh lastmod on every URL — use ONLY for intentional site-wide
    // changes (template/layout overhaul), never on routine regeneration.
    const touchAll = process.env.SITEMAP_TOUCH_ALL === '1';
    const prevLastmod = touchAll ? new Map() : loadExistingLastmods(PROJECT_ROOT);
    // SITEMAP_TOUCH_FILE=<path> — file with one URL per line whose pages GENUINELY
    // changed this run; they get lastmod=today. Honest per-URL bump, unlike the
    // blanket TOUCH_ALL. Everything else keeps its preserved date.
    const touchFile = process.env.SITEMAP_TOUCH_FILE;
    const touched = new Set(touchFile
        ? readFileSync(touchFile, 'utf-8').split('\n').map(l => l.trim()).filter(Boolean)
        : []);
    // Preserve an existing URL's lastmod; new and explicitly-touched URLs get today.
    const lm = (loc) => touched.has(loc) ? today : (prevLastmod.get(loc) || today);
    if (touchAll) console.log('SITEMAP_TOUCH_ALL=1 — stamping today on every URL');
    else console.log(`Preserving lastmod for ${prevLastmod.size} known URLs` + (touched.size ? `, touching ${touched.size}` : ''));

    console.log('Fetching from Supabase...');
    const allStickers = await fetchAll('stickers', 'id, club_id, location, image_url', 'id', q => q.eq('status', 'approved'));
    // noindex'ed pages must not sit in the sitemap — contradictory signals.
    const stickers = allStickers.filter(s => !isNoindexedStickerId(s.id));
    if (allStickers.length !== stickers.length)
        console.log(`  excluding ${allStickers.length - stickers.length} noindex'ed stickers from sitemap`);
    const clubs = await fetchAll('clubs', 'id, country, name', 'id');
    const clubById = new Map(clubs.map(c => [c.id, c]));
    console.log(`  ${stickers.length} stickers, ${clubs.length} clubs`);

    const countries = [...new Set(clubs.map(c => (c.country || '').toUpperCase()).filter(Boolean))].sort();

    // Sticker chunks (dynamic 1000/file)
    const chunkCount = Math.max(1, Math.ceil(stickers.length / STICKERS_PER_FILE));
    // Remove stale shards left from when the catalog spanned more chunks.
    for (const f of readdirSync(PROJECT_ROOT)) {
        const m = f.match(/^sitemap-stickers-(\d+)\.xml$/);
        if (m && parseInt(m[1], 10) > chunkCount) {
            unlinkSync(join(PROJECT_ROOT, f));
            console.log(`  removed stale ${f}`);
        }
    }

    // City pages — mirror filesystem (only generated cities exist)
    const citiesDir = join(PROJECT_ROOT, 'cities');
    let cityFiles = [];
    try {
        cityFiles = readdirSync(citiesDir)
            .filter(f => f.endsWith('.html') && f !== 'index.html')
            .map(f => f.replace(/\.html$/, ''));
    } catch {}
    cityFiles.sort();

    // ---- sitemap-main.xml ----
    const staticPages = [
        { loc: '/', changefreq: 'daily', priority: '1.0' },
        { loc: '/quiz.html', changefreq: 'weekly', priority: '0.9' },
        { loc: '/leaderboard.html', changefreq: 'hourly', priority: '0.7' },
        { loc: '/stickerstat.html', changefreq: 'daily', priority: '0.6' },
        { loc: '/rating.html', changefreq: 'daily', priority: '0.7' },
        { loc: '/battle.html', changefreq: 'weekly', priority: '0.6' },
        { loc: '/about.html', changefreq: 'monthly', priority: '0.3' },
        { loc: '/privacy.html', changefreq: 'monthly', priority: '0.2' },
        { loc: '/terms.html', changefreq: 'monthly', priority: '0.2' },
        // v3 (SPEC §6): catalogue.html, cities/ and map.html became redirects, so they are out. Quizzes deferred: quiz pages stay.
        ...(stickers.some(s => s.club_id == null) && existsSync(join(PROJECT_ROOT, 'identify', 'index.html')) ? [{ loc: '/identify/', changefreq: 'daily', priority: '0.6' },
            ...readdirSync(join(PROJECT_ROOT, 'identify')).filter(f => /^\d+\.html$/.test(f)).sort((x, y) => parseInt(x) - parseInt(y))
                .map(f => ({ loc: `/identify/${f}`, changefreq: 'daily', priority: '0.5' }))] : []),
        ...(existsSync(join(PROJECT_ROOT, 'collections', 'index.html')) ? [{ loc: '/collections/', changefreq: 'daily', priority: '0.8' },
            ...readdirSync(join(PROJECT_ROOT, 'collections')).filter(f => /^\d+\.html$/.test(f)).sort((x, y) => parseInt(x) - parseInt(y))
                .map(f => ({ loc: `/collections/${f}`, changefreq: 'weekly', priority: '0.5' }))] : []),
        ...(existsSync(join(PROJECT_ROOT, 'blog', 'index.html')) ? [{ loc: '/blog/', changefreq: 'weekly', priority: '0.6' },
            ...readdirSync(join(PROJECT_ROOT, 'blog')).filter(f => f.endsWith('.html') && f !== 'index.html').sort()
                .map(f => ({ loc: `/blog/${f}`, changefreq: 'monthly', priority: '0.6' }))] : []),
    ];
    // v3 numbered pages (<base>/<n>.html, self-canonical, indexable) and countries/<CODE>/clubs.html: mirror the filesystem,
    // so only pages that exist go in, and a page removed when a collection shrank drops out by itself.
    const subPages = (dir, base) => existsSync(join(PROJECT_ROOT, dir, base)) ? readdirSync(join(PROJECT_ROOT, dir, base))
        .filter(f => /^(\d+|clubs)\.html$/.test(f)).sort((a, b) => (parseInt(a) || 0) - (parseInt(b) || 0)).map(f => `/${dir}/${base}/${f}`) : [];
    const maxLm = {}; // filename -> max lastmod used, for the index
    const track = (file, val) => { if (!maxLm[file] || val > maxLm[file]) maxLm[file] = val; };

    let mainXml = xmlOpen();
    for (const p of staticPages) {
        const loc = `${BASE_URL}${p.loc}`;
        const d = lm(loc); track('sitemap-main.xml', d);
        mainXml += urlEntry(loc, d, p.changefreq, p.priority);
    }
    for (const cc of countries) {
        const loc = `${BASE_URL}/countries/${cc}.html`;
        const d = lm(loc); track('sitemap-main.xml', d);
        mainXml += urlEntry(loc, d, 'weekly', '0.8');
        for (const sub of subPages('countries', cc)) { const l = `${BASE_URL}${sub}`, dd = lm(l); track('sitemap-main.xml', dd); mainXml += urlEntry(l, dd, 'weekly', '0.6'); }
    }
    for (const club of clubs) {
        const loc = `${BASE_URL}/clubs/${club.id}.html`;
        const d = lm(loc); track('sitemap-main.xml', d);
        mainXml += urlEntry(loc, d, 'weekly', '0.7');
        for (const sub of subPages('clubs', String(club.id))) { const l = `${BASE_URL}${sub}`, dd = lm(l); track('sitemap-main.xml', dd); mainXml += urlEntry(l, dd, 'weekly', '0.5'); }
    }
    mainXml += '</urlset>\n';
    writeFileSync(join(PROJECT_ROOT, 'sitemap-main.xml'), mainXml, 'utf-8');
    console.log(`  sitemap-main.xml — ${staticPages.length} static + ${countries.length} countries + ${clubs.length} clubs`);

    // ---- sitemap-cities.xml ----
    let citiesXml = xmlOpen();
    for (const slug of cityFiles) {
        const loc = `${BASE_URL}/cities/${slug}.html`;
        const d = lm(loc); track('sitemap-cities.xml', d);
        citiesXml += urlEntry(loc, d, 'weekly', '0.7');
        for (const sub of subPages('cities', slug)) { const l = `${BASE_URL}${sub}`, dd = lm(l); track('sitemap-cities.xml', dd); citiesXml += urlEntry(l, dd, 'weekly', '0.5'); }
    }
    citiesXml += '</urlset>\n';
    writeFileSync(join(PROJECT_ROOT, 'sitemap-cities.xml'), citiesXml, 'utf-8');
    console.log(`  sitemap-cities.xml — ${cityFiles.length} cities`);

    // ---- sitemap-stickers-N.xml ----
    let imagesTotal = 0;
    for (let i = 0; i < chunkCount; i++) {
        const chunk = stickers.slice(i * STICKERS_PER_FILE, (i + 1) * STICKERS_PER_FILE);
        const file = `sitemap-stickers-${i + 1}.xml`;
        let xml = xmlOpen(true);
        for (const s of chunk) {
            const loc = `${BASE_URL}/stickers/${s.id}.html`;
            const d = lm(loc); track(file, d);
            const img = imageBlock(s, clubById.get(s.club_id));
            if (img) imagesTotal++;
            xml += `<url><loc>${loc}</loc><lastmod>${d}</lastmod><changefreq>monthly</changefreq><priority>0.6</priority>${img}</url>\n`;
        }
        xml += '</urlset>\n';
        writeFileSync(join(PROJECT_ROOT, file), xml, 'utf-8');
        console.log(`  sitemap-stickers-${i + 1}.xml — ${chunk.length} stickers (IDs ${chunk[0].id}..${chunk[chunk.length - 1].id})`);
    }
    console.log(`  image extension: ${imagesTotal}/${stickers.length} stickers carry <image:image>`);

    // ---- sitemap.xml (index) — each sub-sitemap's lastmod = newest URL inside it ----
    const subFiles = ['sitemap-main.xml', 'sitemap-cities.xml',
        ...Array.from({ length: chunkCount }, (_, i) => `sitemap-stickers-${i + 1}.xml`)];
    let indexXml = '<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n';
    for (const file of subFiles) {
        indexXml += `<sitemap><loc>${BASE_URL}/${file}</loc><lastmod>${maxLm[file] || today}</lastmod></sitemap>\n`;
    }
    indexXml += '</sitemapindex>\n';
    writeFileSync(join(PROJECT_ROOT, 'sitemap.xml'), indexXml, 'utf-8');
    console.log(`  sitemap.xml — index with ${subFiles.length} sub-sitemaps`);

    console.log('\nDone. today=' + today + (touchAll ? ' (touched all)' : ' (lastmod preserved for existing URLs)'));
}

main().catch(err => {
    console.error('Fatal:', err);
    process.exit(1);
});
