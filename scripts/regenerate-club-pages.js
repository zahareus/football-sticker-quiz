#!/usr/bin/env node

/**
 * Regenerate club and country pages by club IDs
 *
 * Usage: node regenerate-club-pages.js <club_ids>
 * Example: node regenerate-club-pages.js 123,456
 */

import { readFileSync, writeFileSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { fetchClubWiki, hasWikiLink, wikiIsCurrent } from './club-wiki.js';

import { createSupabaseClient } from './seo-helpers.js';

const __scriptsDir = dirname(fileURLToPath(import.meta.url));

const PROJECT_ROOT = join(__scriptsDir, '..');

const clubIdsArg = process.argv[2] || process.env.CLUB_IDS;
if (!clubIdsArg) {
    console.log('No club IDs provided, skipping club page regeneration');
    process.exit(0);
}
const supabase = createSupabaseClient();
// "all": every club (overnight-regen.sh final phase); otherwise a comma list of ids.
const clubIds = clubIdsArg === 'all'
    ? await (await import('./v3/build.js')).allClubIds() // paged: PostgREST caps one response at 1000 rows
    : clubIdsArg.split(',').map(id => parseInt(id.trim())).filter(id => !isNaN(id));
if (clubIds.length === 0) {
    console.log('No valid club IDs provided');
    process.exit(0);
}

console.log(`🔄 Regenerating pages for ${clubIds.length} club(s)\n`);

// Load wiki cache
let wikiCache = {};
try {
    wikiCache = JSON.parse(readFileSync(join(PROJECT_ROOT, 'scripts/wiki-cache.json'), 'utf-8'));
} catch {}

// ─── Main ────────────────────────────────────────────────────────────────────

// v3 (SPEC §4): club pages (+ numbered pages) and their country pages come from scripts/v3/build.js.
async function regenerateClubPages() {
    try {
        const { data: clubs, error: clubsError } = await supabase.from('clubs').select('id, name, country, web').in('id', clubIds);
        if (clubsError) throw clubsError;
        if (!clubs || clubs.length === 0) {
            console.log('No clubs found with provided IDs');
            return;
        }
        let fetched = 0; // Wikipedia intro for clubs whose link arrived after their sticker page was built
        for (const c of clubs) {
            if (wikiIsCurrent(c, wikiCache[c.id]) || !hasWikiLink(c)) continue;
            const entry = await fetchClubWiki(c);
            if (entry) { wikiCache[c.id] = entry; fetched++; }
        }
        if (fetched) writeFileSync(join(PROJECT_ROOT, 'scripts/wiki-cache.json'), JSON.stringify(wikiCache, null, 2)); // build.js re-reads it
        const { buildClubs, buildCountries } = await import('./v3/build.js');
        await buildClubs(clubs.map(c => c.id));
        await buildCountries([...new Set(clubs.map(c => c.country.toUpperCase()))]);
        console.log('\n✅ Club page regeneration complete!');
    } catch (error) {
        console.error('❌ Error:', error.message);
        process.exit(1);
    }
}

regenerateClubPages();
