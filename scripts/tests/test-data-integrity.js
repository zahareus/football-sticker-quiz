#!/usr/bin/env node

/**
 * Data integrity tests — DB↔HTML parity, storage variants, sitemap freshness, city sync.
 *
 * These tests detect SYSTEMIC issues that the existing generator tests miss:
 * - test-generators.js verifies each generator's OUTPUT is well-formed,
 *   but assumes you'll run it after every relevant change.
 * - These tests verify that the actual STATE of the deployed site matches
 *   the database, regardless of whether someone forgot to run a generator.
 *
 * Run: node scripts/tests/test-data-integrity.js
 *      npm run test:integrity
 */

import { createClient } from '@supabase/supabase-js';
import { existsSync, readdirSync, readFileSync, statSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = join(__dirname, '..', '..');
dotenv.config({ path: join(__dirname, '..', '.env') });

const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_ANON_KEY);

let passed = 0, failed = 0;
const failures = [];

function assert(condition, name) {
    if (condition) { passed++; process.stdout.write('.'); }
    else { failed++; failures.push(name); process.stdout.write('✗'); }
}

async function fetchAll(table, select, order = 'id') {
    const PAGE = 1000;
    const out = [];
    let offset = 0;
    while (true) {
        const { data, error } = await supabase.from(table).select(select).order(order, { ascending: true }).range(offset, offset + PAGE - 1);
        if (error) throw new Error(`${table}: ${error.message}`);
        if (!data || data.length === 0) break;
        out.push(...data);
        if (data.length < PAGE) break;
        offset += PAGE;
    }
    return out;
}

// ─── Test: DB↔HTML parity ────────────────────────────────────────────────

async function testDbHtmlParity() {
    console.log('\n\n🔁 DB↔HTML Parity Tests');

    const stickers = await fetchAll('stickers', 'id');
    const clubs = await fetchAll('clubs', 'id, country');
    const countriesInDb = [...new Set(clubs.map(c => (c.country || '').toUpperCase()).filter(Boolean))];

    // Stickers
    const stickerHtmls = readdirSync(join(PROJECT_ROOT, 'stickers')).filter(f => f.endsWith('.html'));
    const stickerHtmlIds = new Set(stickerHtmls.map(f => parseInt(f.replace('.html', ''))).filter(n => !isNaN(n)));
    const stickerDbIds = new Set(stickers.map(s => s.id));
    const missingSticker = [...stickerDbIds].filter(id => !stickerHtmlIds.has(id));
    const orphanSticker = [...stickerHtmlIds].filter(id => !stickerDbIds.has(id));
    assert(missingSticker.length === 0, `stickers: 0 missing HTML (found ${missingSticker.length}: ${missingSticker.slice(0, 10).join(',')})`);
    assert(orphanSticker.length === 0, `stickers: 0 orphan HTML (found ${orphanSticker.length}: ${orphanSticker.slice(0, 10).join(',')})`);

    // Clubs
    const clubHtmls = readdirSync(join(PROJECT_ROOT, 'clubs')).filter(f => f.endsWith('.html'));
    const clubHtmlIds = new Set(clubHtmls.map(f => parseInt(f.replace('.html', ''))).filter(n => !isNaN(n)));
    const clubDbIds = new Set(clubs.map(c => c.id));
    const missingClub = [...clubDbIds].filter(id => !clubHtmlIds.has(id));
    const orphanClub = [...clubHtmlIds].filter(id => !clubDbIds.has(id));
    assert(missingClub.length === 0, `clubs: 0 missing HTML (found ${missingClub.length})`);
    assert(orphanClub.length === 0, `clubs: 0 orphan HTML (found ${orphanClub.length})`);

    // Countries
    const countryHtmls = readdirSync(join(PROJECT_ROOT, 'countries')).filter(f => f.endsWith('.html'));
    const countryHtmlCodes = new Set(countryHtmls.map(f => f.replace('.html', '').toUpperCase()));
    const countryDbCodes = new Set(countriesInDb);
    const missingCountry = [...countryDbCodes].filter(c => !countryHtmlCodes.has(c));
    const orphanCountry = [...countryHtmlCodes].filter(c => !countryDbCodes.has(c));
    assert(missingCountry.length === 0, `countries: 0 missing HTML (${missingCountry.join(',')})`);
    assert(orphanCountry.length === 0, `countries: 0 orphan HTML (${orphanCountry.join(',')})`);
}

// ─── Test: Storage _web.webp/_thumb.webp variants for last 30 days ───────

async function testStorageVariants() {
    console.log('\n\n🖼  Storage Variants Tests (last 30 days)');

    const since = new Date(Date.now() - 30 * 86400_000).toISOString();
    const { data: recent, error } = await supabase
        .from('stickers')
        .select('id, image_url, created_at')
        .gte('created_at', since)
        .order('id', { ascending: true });
    if (error) {
        assert(false, `fetch recent stickers: ${error.message}`);
        return;
    }

    const sample = recent.slice(0, 50); // cap at 50 to keep CI fast
    const CONCURRENCY = 10;
    const missing = [];

    for (let i = 0; i < sample.length; i += CONCURRENCY) {
        const batch = sample.slice(i, i + CONCURRENCY);
        await Promise.all(batch.map(async s => {
            const webUrl = s.image_url.replace(/\.[a-z]+$/i, '_web.webp');
            const thumbUrl = s.image_url.replace(/\.[a-z]+$/i, '_thumb.webp');
            const [webRes, thumbRes] = await Promise.all([
                fetch(webUrl, { method: 'HEAD' }),
                fetch(thumbUrl, { method: 'HEAD' })
            ]);
            if (!webRes.ok) missing.push(`#${s.id} _web ${webRes.status}`);
            if (!thumbRes.ok) missing.push(`#${s.id} _thumb ${thumbRes.status}`);
        }));
    }

    assert(missing.length === 0, `last 30d: 0 missing variants (found ${missing.length}: ${missing.slice(0, 5).join(', ')})`);
}

// ─── Test: Sitemap freshness ─────────────────────────────────────────────

async function testSitemapFreshness() {
    console.log('\n\n🗺  Sitemap Freshness Tests');

    const sitemapFiles = ['sitemap.xml', 'sitemap-main.xml', 'sitemap-cities.xml'];
    const stickerSitemaps = readdirSync(PROJECT_ROOT)
        .filter(f => /^sitemap-stickers-\d+\.xml$/.test(f))
        .sort();
    sitemapFiles.push(...stickerSitemaps);

    for (const f of sitemapFiles) {
        const path = join(PROJECT_ROOT, f);
        assert(existsSync(path), `${f}: file exists`);
    }

    // sitemap.xml index references all sub-sitemaps
    const indexXml = readFileSync(join(PROJECT_ROOT, 'sitemap.xml'), 'utf-8');
    assert(indexXml.includes('sitemap-cities.xml'), 'sitemap.xml: references cities sub-sitemap');
    assert(indexXml.includes('sitemap-main.xml'), 'sitemap.xml: references main sub-sitemap');
    for (const sf of stickerSitemaps) {
        assert(indexXml.includes(sf), `sitemap.xml: references ${sf}`);
    }

    // Newest sticker sitemap covers max DB sticker ID (noindex'ed stickers are
    // deliberately absent from the sitemap — skip them when picking the max).
    let noindexIds = new Set();
    try { noindexIds = new Set(JSON.parse(readFileSync(join(PROJECT_ROOT, 'scripts', 'noindex-blocklist.json'), 'utf-8'))); } catch {}
    const { data: latestRows } = await supabase.from('stickers').select('id').order('id', { ascending: false }).limit(50);
    const maxDbId = (latestRows || []).map(r => r.id).find(id => !noindexIds.has(id));
    if (maxDbId) {
        const lastSticker = stickerSitemaps[stickerSitemaps.length - 1];
        const lastXml = readFileSync(join(PROJECT_ROOT, lastSticker), 'utf-8');
        assert(lastXml.includes(`/stickers/${maxDbId}.html`), `${lastSticker}: covers max DB sticker #${maxDbId}`);
    }

    // lastmod in main sitemap must be a valid, non-future date.
    // NOTE: we deliberately do NOT require freshness (e.g. "within 7 days").
    // The mid-May crawl-budget regression was caused by churning lastmod=today
    // on every regen; fix ce05eb6cf preserves per-URL lastmod. A "must be recent"
    // assertion would re-introduce exactly the churn we removed.
    const mainXml = readFileSync(join(PROJECT_ROOT, 'sitemap-main.xml'), 'utf-8');
    const lastmodMatch = mainXml.match(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/);
    if (lastmodMatch) {
        const ageDays = (Date.now() - new Date(lastmodMatch[1]).getTime()) / 86400_000;
        assert(!Number.isNaN(ageDays), `sitemap-main.xml: lastmod is a valid date (${lastmodMatch[1]})`);
        assert(ageDays >= -1, `sitemap-main.xml: lastmod not in the future (was ${Math.round(ageDays)}d ago)`);
    } else {
        assert(false, 'sitemap-main.xml: has <lastmod>');
    }

    // Index consistency: each sitemap.xml entry's lastmod must equal the newest
    // per-URL lastmod inside its sub-sitemap, and never sit in the future —
    // catches index/sub-sitemap drift that per-file checks above can't see.
    const todayStr = new Date().toISOString().split('T')[0];
    const indexEntries = [...indexXml.matchAll(/<loc>https:\/\/stickerhunt\.club\/(sitemap-[^<]+\.xml)<\/loc><lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)];
    assert(indexEntries.length >= 3, `sitemap.xml: index entries carry lastmod (found ${indexEntries.length})`);
    for (const [, file, indexLm] of indexEntries) {
        assert(indexLm <= todayStr, `${file}: index lastmod not in the future (${indexLm})`);
        const xml = readFileSync(join(PROJECT_ROOT, file), 'utf-8');
        const dates = [...xml.matchAll(/<lastmod>(\d{4}-\d{2}-\d{2})<\/lastmod>/g)].map(m => m[1]);
        const maxLm = dates.reduce((a, b) => (b > a ? b : a), '0000-00-00');
        assert(indexLm === maxLm, `${file}: index lastmod ${indexLm} == max per-URL lastmod ${maxLm}`);
    }
}

// ─── Test: Geo text sanity ───────────────────────────────────────────────

// clubs.city in the DB is "City, Country"; generators must strip the country
// before pairing with a separately-rendered country name. Regression guard
// for the "Hamburg, Germany, Germany" bug (450+ live pages until 2026-07-07).
async function testNoDoubledCountry() {
    console.log('\n\n🌍 Geo Text Sanity');
    const files = readdirSync(join(PROJECT_ROOT, 'clubs')).filter(f => f.endsWith('.html'));
    const re = /, ([A-Z][A-Za-z ]{2,30}), \1[.,<"]/;
    const bad = [];
    for (const f of files) {
        const head = readFileSync(join(PROJECT_ROOT, 'clubs', f), 'utf-8');
        const headOnly = head.slice(0, head.indexOf('</head>'));
        if (re.test(headOnly)) bad.push(f);
    }
    assert(bad.length === 0, `clubs: 0 pages with doubled country in <head> (found ${bad.length}: ${bad.slice(0, 5).join(', ')})`);
}

// ─── Test: City sync ─────────────────────────────────────────────────────

async function testCitySync() {
    console.log('\n\n🏙  City Sync Tests');

    // Check 5 cities (deterministic — the largest by sticker count)
    const stickers = await fetchAll('stickers', 'id, location');
    const cityCounts = {};
    for (const s of stickers) {
        if (!s.location) continue;
        const city = s.location.split(',')[0].trim();
        if (!city) continue;
        cityCounts[city] = (cityCounts[city] || 0) + 1;
    }
    const top5 = Object.entries(cityCounts)
        .filter(([_, n]) => n >= 3)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5);

    const { cityToSlug } = await import('../seo-helpers.js');
    for (const [city, count] of top5) {
        const slug = cityToSlug(city);
        const path = join(PROJECT_ROOT, 'cities', `${slug}.html`);
        if (!existsSync(path)) {
            assert(false, `cities/${slug}.html exists (DB: ${count} stickers in "${city}")`);
            continue;
        }
        const html = readFileSync(path, 'utf-8');
        // 3.0 city pages are paginated: compare the header count ("385 stickers"), not tiles on page 1.
        const head = html.match(/<div class="chead-id">[\s\S]*?<p class="sm muted num">([\d,]+) stickers?<\/p>/);
        const htmlCount = head ? Number(head[1].replace(/,/g, '')) : (html.match(/data-sticker-id/g) || []).length;
        assert(htmlCount === count, `cities/${slug}.html sticker count: HTML ${htmlCount} == DB ${count}`);
    }
}

// ─── Run ─────────────────────────────────────────────────────────────────

async function main() {
    console.log('🧪 StickerHunt Data Integrity Tests\n');
    if (!process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
        console.log('⏭  SUPABASE_URL/ANON_KEY not set — skipping integrity tests.');
        process.exit(0);
    }
    await testDbHtmlParity();
    await testStorageVariants();
    await testSitemapFreshness();
    await testNoDoubledCountry();
    await testCitySync();
    console.log(`\n\n${'═'.repeat(50)}`);
    console.log(`Results: ${passed} passed, ${failed} failed`);
    if (failures.length > 0) {
        console.log('\nFailed:');
        failures.forEach(f => console.log(`  ✗ ${f}`));
    }
    console.log('═'.repeat(50));
    process.exit(failed > 0 ? 1 : 0);
}

main().catch(e => { console.error('Fatal:', e.message); process.exit(1); });
