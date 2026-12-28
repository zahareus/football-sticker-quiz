#!/usr/bin/env node

/**
 * Homepage, /identify/, app page shells, /collections/ + search-index.json, blog and sitemaps.
 *
 * Usage: node generate-static-pages.js --homepage-only
 * The flag stays required: the old full mode (own copies of the sticker, club and country pages) broke pages on
 * 2026-05-27 and was removed on 2026-12-25. Those pages have their own generators, see docs/commands.md.
 */

import { execFileSync } from 'child_process';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));

if (!process.argv.includes('--homepage-only')) {
    console.error('Only --homepage-only is supported. Sticker, club, country and city pages: see docs/commands.md');
    process.exit(1);
}

const run = script => execFileSync('node', [join(__dirname, script)], { stdio: 'inherit' });

try {
    const { buildHome, buildIdentify, buildAppPages, buildCollections } = await import('./v3/build.js');
    // A blog failure keeps the old blog/ files and must not stop the rest. Before the home page, which links only posts that have a page.
    try { run('generate-blog.js'); } catch (e) { console.error('❌ blog:', e.message); process.exitCode = 1; }
    console.log('\n🏠 Generating index page (v3)...');
    await buildHome();
    console.log('\n❓ Generating /identify/ (v3)...');
    await buildIdentify();
    buildAppPages(); // browser-drawn pages (add.html…): shell only, no data
    console.log('\n🗂  Generating /collections/ + search-index.json (v3)...');
    try { await buildCollections(); } catch (e) { console.error('❌', e.message); process.exitCode = 1; } // old files stay; the rest still runs
    console.log('\n📋 Generating sitemaps...');
    run('generate-sitemaps.js');
    console.log('\n✅ Homepage-only generation complete!');
} catch (error) {
    console.error('❌ Fatal error:', error);
    process.exit(1);
}
