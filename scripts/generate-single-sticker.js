#!/usr/bin/env node

/**
 * Generate static HTML pages for a single sticker
 * This script is designed to be called after a new sticker is uploaded
 * It generates: sticker page, club page, and country page
 *
 * Usage: node generate-single-sticker.js <sticker_id>
 * Environment: STICKER_ID can also be passed as env variable
 */

import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { fetchClubWiki, hasWikiLink, wikiIsCurrent } from './club-wiki.js';

import { createSupabaseClient } from './seo-helpers.js';

// Configuration
const BASE_URL = "https://stickerhunt.club";

// Get script directory and project root
const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const PROJECT_ROOT = join(__dirname, '..');

// Get sticker ID from command line or environment
const stickerId = parseInt(process.argv[2] || process.env.STICKER_ID);

if (!stickerId || isNaN(stickerId)) {
    console.error('❌ Error: Sticker ID is required');
    console.error('Usage: node generate-single-sticker.js <sticker_id>');
    console.error('Or set STICKER_ID environment variable');
    process.exit(1);
}

console.log(`🚀 Generating pages for sticker #${stickerId}...\n`);

// Initialize Supabase client
const supabase = createSupabaseClient();

// Load wiki cache
let wikiCache = {};
let wikiCacheDirty = false;
try {
    wikiCache = JSON.parse(readFileSync(join(PROJECT_ROOT, 'scripts/wiki-cache.json'), 'utf-8'));
} catch {
    // No cache available
}

/**
 * Auto-fetch wiki data for a club if it has a wikipedia URL but is missing from cache
 */
async function ensureWikiData(club) {
    const clubId = String(club.id);
    if (wikiIsCurrent(club, wikiCache[clubId])) return; // already cached for this link
    if (!hasWikiLink(club)) return; // no wiki URL
    const entry = await fetchClubWiki(club);
    if (entry) { wikiCache[clubId] = entry; wikiCacheDirty = true; }
}

function saveWikiCacheIfDirty() {
    if (wikiCacheDirty) {
        writeFileSync(join(PROJECT_ROOT, 'scripts/wiki-cache.json'), JSON.stringify(wikiCache, null, 2));
        console.log('  💾 Wiki cache updated');
    }
}

/**
 * Main function
 */
// v3 (SPEC §4): pages come from scripts/v3/build.js. Kept here: the CLI, wiki fetch for a club new to the cache, and
// STICKER_PAGE_ONLY (bulk runs: sticker page only, wiki cache not written — parallel runs would race on the file).
// v3 has no prev/next navigation, so the old "update the previous sticker's page" step is gone.
async function generatePagesForSticker() {
    try {
        const { data: sticker, error } = await supabase
            .from('stickers').select('id, status, clubs(*)').eq('id', stickerId).maybeSingle();
        if (error) throw error;
        // Not visible (deleted, or pending/rejected hidden by RLS from the anon key): no page, exit 0 —
        // the workflow loop runs under bash -e and one such id must not drop the rest of the batch.
        if (!sticker || sticker.status !== 'approved') {
            console.warn(`  ⚠ sticker #${stickerId} is not an approved sticker (${sticker?.status || 'not visible'}): no page`);
            return;
        }
        const club = sticker.clubs; // null = club unknown ("Which club is this?")
        if (club) await ensureWikiData(club);

        const { buildSticker, buildClubs, buildCountries } = await import('./v3/build.js');
        await buildSticker(stickerId, undefined, { wiki: wikiCache });
        if (!process.env.STICKER_PAGE_ONLY && club) {
            saveWikiCacheIfDirty(); // before the club page reads wiki-cache.json
            await buildClubs([club.id]);
            await buildCountries([club.country.toUpperCase()]);
        }
        console.log(`\n✅ Generation complete: ${BASE_URL}/stickers/${stickerId}.html`);
    } catch (error) {
        console.error('❌ Error:', error.message);
        process.exit(1);
    }
}

// Run the generator
generatePagesForSticker();
