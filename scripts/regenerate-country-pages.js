#!/usr/bin/env node

/**
 * Regenerate country pages: all, or the listed ones
 * Usage: node regenerate-country-pages.js [ENG,DEU]
 */

// v3 (SPEC §4): every country page (+ numbered pages and countries/<CODE>/clubs.html) comes from scripts/v3/build.js.
async function main() {
    console.log('🚀 Regenerating all country pages (v3)...\n');
    try {
        const { buildCountries } = await import('./v3/build.js');
        await buildCountries(process.argv[2] ? process.argv[2].split(',') : null);
        console.log('\n✅ Done!');
    } catch (error) {
        console.error('❌ Error:', error.message);
        process.exit(1);
    }
}

main();
