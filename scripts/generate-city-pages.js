#!/usr/bin/env node

/**
 * Generate city pages for StickerHunt
 * Groups stickers by city name and generates a page for each city with 3+ stickers
 *
 * Usage: node generate-city-pages.js
 */

import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

import { createSupabaseClient } from './seo-helpers.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = join(__dirname, '..');

const MIN_STICKERS_PER_CITY = 2;
const WIKI_API_DELAY_MS = 500;

// Initialize Supabase client
const supabase = createSupabaseClient();

// ============================================================
// Wikipedia / Wikidata fetching for cities
// ============================================================

let cityWikiCache = {};
const CITY_WIKI_CACHE_PATH = join(PROJECT_ROOT, 'scripts/city-wiki-cache.json');

function loadCityWikiCache() {
    try {
        cityWikiCache = JSON.parse(readFileSync(CITY_WIKI_CACHE_PATH, 'utf-8'));
        console.log(`  Loaded city wiki cache with ${Object.keys(cityWikiCache).length} entries`);
    } catch {
        cityWikiCache = {};
    }
}

function saveCityWikiCache() {
    writeFileSync(CITY_WIKI_CACHE_PATH, JSON.stringify(cityWikiCache, null, 2), 'utf-8');
}

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

async function fetchCityWikiData(cityName) {
    // Check cache first
    if (cityWikiCache[cityName]) {
        return cityWikiCache[cityName];
    }

    console.log(`    Fetching Wikipedia data for: ${cityName}`);
    const result = { intro: '', population: null, country: null, wikiUrl: null };
    const get = url => fetch(url, { headers: { 'User-Agent': 'StickerHuntBot/1.0 (https://stickerhunt.club)' }, signal: AbortSignal.timeout(10000) });
    let answered = false; // Wikipedia said yes or no; a refusal (429, 5xx, timeout) is neither and must be asked again

    try {
        // Step 1: Get Wikidata entity by English Wikipedia title
        const wdUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&sites=enwiki&titles=${encodeURIComponent(cityName)}&props=claims|sitelinks&format=json`;
        const wdResponse = await get(wdUrl);
        const wdData = await wdResponse.json();

        const entities = wdData.entities || {};
        const entityId = Object.keys(entities).find(id => id !== '-1');

        if (entityId && entities[entityId]) {
            const entity = entities[entityId];
            const claims = entity.claims || {};

            // Population (P1082) — get most recent value
            if (claims.P1082 && claims.P1082.length > 0) {
                const popClaim = claims.P1082[claims.P1082.length - 1];
                const popValue = popClaim?.mainsnak?.datavalue?.value?.amount;
                if (popValue) {
                    result.population = parseInt(popValue.replace('+', ''));
                }
            }

            // Country (P17)
            if (claims.P17 && claims.P17.length > 0) {
                const countryClaim = claims.P17[claims.P17.length - 1];
                const countryEntityId = countryClaim?.mainsnak?.datavalue?.value?.id;
                if (countryEntityId) {
                    // Fetch country name from Wikidata
                    try {
                        const countryUrl = `https://www.wikidata.org/w/api.php?action=wbgetentities&ids=${countryEntityId}&props=labels&languages=en&format=json`;
                        const countryResp = await get(countryUrl);
                        const countryData = await countryResp.json();
                        result.country = countryData.entities?.[countryEntityId]?.labels?.en?.value || null;
                    } catch {}
                }
            }

            // Get Wikipedia URL from sitelinks
            if (entity.sitelinks?.enwiki?.title) {
                result.wikiUrl = `https://en.wikipedia.org/wiki/${encodeURIComponent(entity.sitelinks.enwiki.title)}`;
            }
        }

    } catch (err) {
        console.log(`    Warning: no Wikidata facts for ${cityName}: ${err.message}`); // the text below does not need them
    }

    try {
        // Step 2: Fetch English Wikipedia intro (whole: the page trims it to full sentences)
        await sleep(200);
        const wpUrl = `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(cityName)}`;
        const wpResponse = await get(wpUrl);
        if (wpResponse.status === 404) answered = true;
        else if (!wpResponse.ok) throw new Error(`Wikipedia HTTP ${wpResponse.status}`);
        else {
            const wpData = await wpResponse.json();
            answered = true;
            if (wpData.extract && wpData.type !== 'disambiguation') {
                result.intro = wpData.extract.trim();
                if (!result.wikiUrl && wpData.content_urls?.desktop?.page) {
                    result.wikiUrl = wpData.content_urls.desktop.page;
                }
            }
        }

    } catch (err) {
        console.log(`    Warning: Could not fetch wiki data for ${cityName}: ${err.message}`);
    }

    // Cache result (the workflow commits the file)
    if (answered) {
        cityWikiCache[cityName] = result;
        saveCityWikiCache();
    }

    return result;
}

// ============================================================
// City page generation functions

// ============================================================
// Index page generation

// ============================================================
// Data fetching
// ============================================================

async function fetchAllStickers() {
    console.log('Fetching all stickers with location data...');
    let allStickers = [];
    let offset = 0;
    const PAGE_SIZE = 1000;
    let hasMore = true;

    while (hasMore) {
        const { data, error } = await supabase
            .from('stickers')
            .select('id, club_id, image_url, location, latitude, longitude, found')
            .not('location', 'is', null)
            .eq('status', 'approved')
            .order('id')
            .range(offset, offset + PAGE_SIZE - 1);

        if (error) {
            console.error('Error fetching stickers:', error.message);
            break;
        }

        if (data && data.length > 0) {
            allStickers = allStickers.concat(data);
            offset += PAGE_SIZE;
            if (data.length < PAGE_SIZE) hasMore = false;
        } else {
            hasMore = false;
        }
    }

    console.log(`  Fetched ${allStickers.length} stickers with location data`);
    return allStickers;
}

// ============================================================
// Main
// ============================================================

async function main() {
    console.log('=== StickerHunt City Pages Generator ===\n');

    // Fetch data
    const allStickers = await fetchAllStickers();

    // Group stickers by city name (first part of location before comma)
    const cityGroups = Object.create(null); // a member can type "constructor" as the city
    allStickers.forEach(sticker => {
        if (!sticker.location) return;
        const cityName = sticker.location.split(',')[0].trim();
        if (!cityName) return;

        if (!cityGroups[cityName]) {
            cityGroups[cityName] = [];
        }
        cityGroups[cityName].push(sticker);
    });

    // Filter cities with MIN_STICKERS_PER_CITY+ stickers
    const qualifiedCities = Object.entries(cityGroups)
        .filter(([_, stickers]) => stickers.length >= MIN_STICKERS_PER_CITY)
        .sort((a, b) => b[1].length - a[1].length);

    console.log(`\nFound ${Object.keys(cityGroups).length} unique cities, ${qualifiedCities.length} with ${MIN_STICKERS_PER_CITY}+ stickers\n`);

    // Wikipedia data for new cities lands in city-wiki-cache.json; the v3 renderer reads it from there.
    loadCityWikiCache();
    for (const [cityName] of qualifiedCities) {
        if (!cityWikiCache[cityName]) { await fetchCityWikiData(cityName); await sleep(WIKI_API_DELAY_MS); }
    }

    // v3 (SPEC §4): pages come from scripts/v3. cities/index.html is no longer written: /cities/ redirects to /collections/.
    const { buildCities } = await import('./v3/build.js');
    await buildCities(qualifiedCities.map(([name]) => name));
    console.log(`\n=== Done! Generated ${qualifiedCities.length} city pages (v3) ===`);
}

main().catch(err => {
    console.error('Fatal error:', err);
    process.exit(1);
});
