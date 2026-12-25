#!/usr/bin/env node

/**
 * Generate city pages for StickerHunt
 * Groups stickers by city name and generates a page for each city with 3+ stickers
 *
 * Usage: node generate-city-pages.js
 */

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

import {
    COUNTRY_NAMES,
    createSupabaseClient,
    cleanTrailingQuery, toLocalImg, getThumbnailUrl,
    replacePlaceholders, generateBreadcrumbs, generateBreadcrumbSchema,
    getOptimizedImageUrl,
    selectTopRatedStickers, generateMultilingualMeta,
    cityToSlug,
    stripEmoji,
    escapeForJsHtmlString,
    escapeHtml, safeUrl
} from './seo-helpers.js';

// Configuration
const BASE_URL = "https://stickerhunt.club";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = join(__dirname, '..');

const MIN_STICKERS_PER_CITY = 2;
const WIKI_API_DELAY_MS = 500;

// Initialize Supabase client
const supabase = createSupabaseClient();

// Reverse mapping: country name -> code
const COUNTRY_CODES = {};
for (const [code, name] of Object.entries(COUNTRY_NAMES)) {
    COUNTRY_CODES[name] = code;
}

function getCountryName(code) {
    return COUNTRY_NAMES[code?.toUpperCase()] || code;
}

function getCountryCode(name) {
    return COUNTRY_CODES[name] || null;
}

let _criticalCssCache = null;
function loadCriticalCss() {
    if (_criticalCssCache !== null) return _criticalCssCache;
    const p = join(PROJECT_ROOT, 'templates', '_critical', 'critical.css');
    if (!existsSync(p)) {
        throw new Error(`critical.css not found. Run: node scripts/build-critical-css.js`);
    }
    _criticalCssCache = readFileSync(p, 'utf-8');
    return _criticalCssCache;
}

function loadTemplate(templateName) {
    const templatePath = join(PROJECT_ROOT, 'templates', templateName);
    if (!existsSync(templatePath)) {
        throw new Error(`Template not found: ${templatePath}`);
    }
    let html = readFileSync(templatePath, 'utf-8');
    if (html.includes('{{CRITICAL_CSS}}')) {
        html = html.replaceAll('{{CRITICAL_CSS}}', loadCriticalCss());
    }
    return html;
}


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

function generateCityWikiSection(wikiData) {
    if (!wikiData) return '';

    const facts = [];
    if (wikiData.population) {
        facts.push(`<div class="wiki-fact"><span class="wiki-fact-label">Population</span><span class="wiki-fact-value">${wikiData.population.toLocaleString('en-US')}</span></div>`);
    }
    // Country shown in details block, not in wiki facts

    const hasIntro = wikiData.intro && wikiData.intro.trim().length > 0;
    if (facts.length === 0 && !hasIntro) return '';

    let html = '<div class="wiki-section">';
    if (facts.length > 0) {
        html += `\n    <div class="wiki-facts">\n        ${facts.join('\n        ')}\n    </div>`;
    }
    if (hasIntro) {
        html += `\n    <div class="wiki-intro">\n        <p>${escapeHtml(wikiData.intro)}</p>`;
        if (wikiData.wikiUrl) {
            html += `\n        <p class="wiki-source">Source: <a href="${safeUrl(wikiData.wikiUrl)}" target="_blank" rel="noopener noreferrer">Wikipedia</a></p>`;
        }
        html += `\n    </div>`;
    }
    html += '\n</div>';
    return html;
}

// ============================================================
// City page generation functions
// ============================================================

function generateCityDetails(cityData, clubsMap) {
    const items = [];

    // Clubs represented
    const clubCount = cityData.clubs.length;
    const countriesCount = cityData.countriesRepresented.size;
    items.push(`<p class="club-info-item">📦 Clubs represented: ${clubCount} club${clubCount !== 1 ? 's' : ''} from ${countriesCount} ${countriesCount !== 1 ? 'countries' : 'country'}</p>`);

    // First and latest found
    const withDates = cityData.stickers.filter(s => s.found).sort((a, b) => new Date(a.found) - new Date(b.found));
    if (withDates.length > 0) {
        const fmt = (d) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
        const first = withDates[0];
        const latest = withDates[withDates.length - 1];
        if (withDates.length > 1) {
            items.push(`<p class="club-info-item">📅 First found: ${fmt(first.found)} | Latest: ${fmt(latest.found)}</p>`);
        } else {
            items.push(`<p class="club-info-item">📅 Found: ${fmt(first.found)}</p>`);
        }
    }

    // Top countries by sticker count in this city
    const countryStickers = {};
    cityData.stickers.forEach(s => {
        const club = clubsMap[s.club_id];
        if (!club) return;
        const cc = club.country?.toUpperCase();
        if (cc) countryStickers[cc] = (countryStickers[cc] || 0) + 1;
    });
    const topCountries = Object.entries(countryStickers)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 5);

    if (topCountries.length > 0) {
        const countryLinks = topCountries.map(([code, count]) => {
            const name = getCountryName(code);
            return `<a href="/countries/${code}.html">${name}</a> (${count})`;
        });
        items.push(`<p class="club-info-item">🌍 Most common: ${countryLinks.join(', ')}</p>`);
    }

    return items.join('\n');
}

function generateCityStickerGallery(stickers, clubsMap) {
    if (!stickers || stickers.length === 0) {
        return '<p>No stickers found for this city.</p>';
    }
    let html = '';
    stickers.forEach(sticker => {
        const thumbnailUrl = getThumbnailUrl(sticker.image_url);
        const club = clubsMap[sticker.club_id];
        const clubName = club ? stripEmoji(club.name) : 'Unknown club';
        html += `
                <a href="/stickers/${sticker.id}.html" class="sticker-preview-link">
                    <img src="${thumbnailUrl}"
                         alt="${clubName} football sticker #${sticker.id} found in this city"
                         data-sticker-id="${sticker.id}"
                         class="sticker-preview-image"
                         width="200" height="200"
                         loading="lazy"
                         decoding="async">
                </a>`;
    });
    return html;
}

function generateCityMapSection(stickersWithCoordinates) {
    if (!stickersWithCoordinates || stickersWithCoordinates.length === 0) {
        return '';
    }
    return `
            <div class="club-map-section">
                <h3 class="club-map-heading">Sticker Locations</h3>
                <div id="club-map" class="club-map-container"></div>
                <div class="view-map-btn-container">
                    <a href="/map.html" class="btn btn-nav">View Full Map</a>
                </div>
            </div>
        `;
}

function generateCityMapInitScript(stickersWithCoordinates, clubsMap) {
    if (!stickersWithCoordinates || stickersWithCoordinates.length === 0) {
        return '';
    }
    const avgLat = stickersWithCoordinates.reduce((sum, s) => sum + s.latitude, 0) / stickersWithCoordinates.length;
    const avgLng = stickersWithCoordinates.reduce((sum, s) => sum + s.longitude, 0) / stickersWithCoordinates.length;

    const markers = stickersWithCoordinates.map(sticker => {
        const club = clubsMap[sticker.club_id];
        const clubName = club ? escapeForJsHtmlString(stripEmoji(club.name)) : 'Unknown';
        return `
                (function() {
                    const marker = L.marker([${sticker.latitude}, ${sticker.longitude}]).addTo(cityMap);
                    marker.bindPopup('<div class="nearby-sticker-popup"><strong>${clubName}</strong><a href="/stickers/${sticker.id}.html" class="map-popup-link">View</a></div>');
                    marker.on('mouseover', function() { this.openPopup(); });
                    marker.on('click', function() { this.openPopup(); });
                })();`;
    }).join('\n');

    return `
        document.addEventListener('DOMContentLoaded', function() {
            if (typeof L !== 'undefined' && document.getElementById('club-map')) {
                const cityMap = L.map('club-map').setView([${avgLat}, ${avgLng}], 12);
                L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                    attribution: '&copy; OpenStreetMap contributors'
                }).addTo(cityMap);
                ${markers}
                ${stickersWithCoordinates.length > 1 ? `
                const bounds = L.latLngBounds([
                    ${stickersWithCoordinates.map(s => `[${s.latitude}, ${s.longitude}]`).join(',\n                    ')}
                ]);
                cityMap.fitBounds(bounds, { padding: [30, 30], maxZoom: 15 });
                ` : ''}
            }
        });
    `;
}

// ============================================================
// Index page generation
// ============================================================

function generateCityIndexPage(cities) {
    const template = loadTemplate('country-page.html');

    const totalStickers = cities.reduce((sum, c) => sum + c.stickerCount, 0);
    const pageTitle = `Cities — Football Stickers Found Worldwide | StickerHunt`;
    const metaDescription = `Football stickers found in ${cities.length} cities worldwide. Browse ${totalStickers}+ stickers by city location.`;
    const canonicalUrl = `${BASE_URL}/cities/`;
    const keywords = `football stickers cities, sticker locations, street stickers map, football stickers worldwide`;

    const breadcrumbs = generateBreadcrumbs([
        { text: 'Catalogue', url: '/catalogue.html' },
        { text: 'Cities', url: '/cities/' }
    ]);

    // Sort by sticker count descending
    const sorted = [...cities].sort((a, b) => b.stickerCount - a.stickerCount);

    // City cards in the country-page.html CLUB_CARDS grid format (the template
    // renders {{CLUB_CARDS}}, not the old {{CLUB_LIST}}; the <li> list was
    // silently dropped because no such placeholder exists).
    let clubCardsHtml = '';
    sorted.forEach(city => {
        const countLabel = city.stickerCount === 1 ? '1 sticker' : `${city.stickerCount} stickers`;
        const countryLabel = city.country ? `${city.country} · ` : '';
        clubCardsHtml += `
                <a href="/cities/${city.slug}.html" class="cat-country-card" title="${city.name}">
                    <span class="country-club-thumb-placeholder"></span>
                    <div class="cat-country-info">
                        <span class="cat-country-name">${city.name}</span>
                        <span class="cat-country-meta">${countryLabel}${countLabel}</span>
                    </div>
                </a>`;
    });

    const topCityNames = sorted.slice(0, 5).map(c => c.name).join(', ');
    const seoDescription = `Football stickers spotted across ${cities.length} cities worldwide, ${totalStickers} in total. The most active cities include ${topCityNames}. Browse stickers by city to see what fans have found on the streets near you.`;

    const data = {
        PAGE_TITLE: pageTitle,
        META_DESCRIPTION: metaDescription,
        META_KEYWORDS: keywords,
        CANONICAL_URL: canonicalUrl,
        OG_IMAGE: 'https://stickerhunt.club/metash.png',
        MULTILINGUAL_META: '',
        COUNTRY_NAME: 'Cities',
        COUNTRY_FLAG: '🌍',
        CLUB_COUNT: cities.length,
        TOTAL_STICKERS: totalStickers,
        BREADCRUMBS: breadcrumbs,
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([
            { text: 'Catalogue', url: '/catalogue.html' },
            { text: 'Cities', url: '/cities/' }
        ]),
        MOST_COLLECTED_SECTION: '',
        FEATURED_STICKERS_SECTION: '',
        CLUB_CARDS: clubCardsHtml,
        SEO_DESCRIPTION: seoDescription,
        SCHEMA_JSON_LD: ''
    };

    const html = replacePlaceholders(template, data);
    const outputDir = join(PROJECT_ROOT, 'cities');
    if (!existsSync(outputDir)) mkdirSync(outputDir, { recursive: true });
    const outputPath = join(outputDir, 'index.html');
    writeFileSync(outputPath, html, 'utf-8');
    return outputPath;
}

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

async function fetchAllClubs() {
    console.log('Fetching all clubs...');
    let allClubs = [];
    let offset = 0;
    const PAGE_SIZE = 1000;
    let hasMore = true;

    while (hasMore) {
        const { data, error } = await supabase
            .from('clubs')
            .select('id, name, country, city')
            .order('id')
            .range(offset, offset + PAGE_SIZE - 1);

        if (error) {
            console.error('Error fetching clubs:', error.message);
            break;
        }

        if (data && data.length > 0) {
            allClubs = allClubs.concat(data);
            offset += PAGE_SIZE;
            if (data.length < PAGE_SIZE) hasMore = false;
        } else {
            hasMore = false;
        }
    }

    console.log(`  Fetched ${allClubs.length} clubs`);
    return allClubs;
}

// ============================================================
// Main
// ============================================================

async function main() {
    console.log('=== StickerHunt City Pages Generator ===\n');

    // Fetch data
    const allStickers = await fetchAllStickers();
    const allClubs = await fetchAllClubs();

    // Build clubs map
    const clubsMap = {};
    allClubs.forEach(club => { clubsMap[club.id] = club; });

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
