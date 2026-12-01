/**
 * SEO parity: old pages (rendered by the live generators) vs v3 pages, same DB state.
 *   node scripts/v3/seo-parity.js <oldRoot> <newRoot>     (both contain clubs/ and stickers/)
 * Must be equal: <title>, every <meta name|property> and rel=canonical/alternate in <head>, every JSON-LD block
 * (deep-equal; BreadcrumbList compared with the old "Catalogue" root item removed, which v3 drops by design).
 * Hard fail: emoji in <h1> or <title> (CLS, Iron Rule 4). Reported only: h1 text, internal link count.
 * Exit 1 on any mismatch. Run on fresh main before repointing any generator to scripts/v3/pages.js.
 */
import { readFileSync, readdirSync, existsSync } from 'fs';
import { join } from 'path';
import { isDeepStrictEqual } from 'util';

const [oldRoot, newRoot] = process.argv.slice(2);
if (!oldRoot || !newRoot) { console.error('usage: seo-parity.js <oldRoot> <newRoot>'); process.exit(2); }

const EMOJI = /\p{Extended_Pictographic}|\p{Regional_Indicator}/u;
const head = html => (html.match(/<head>([\s\S]*?)<\/head>/) || ['', ''])[1];
const attrs = tag => Object.fromEntries([...tag.matchAll(/([a-z:-]+)="([^"]*)"/g)].map(m => [m[1], m[2]]));

function extract(html) {
    const h = head(html);
    const meta = {};
    for (const [tag] of h.matchAll(/<meta\b[^>]*>/g)) {
        const a = attrs(tag), key = a.name || a.property;
        if (key && key !== 'viewport') (meta[key] ||= []).push(a.content ?? '');
    }
    for (const [tag] of h.matchAll(/<link\b[^>]*>/g)) {
        const a = attrs(tag);
        if (a.rel === 'canonical' || a.rel === 'alternate') (meta[`link:${a.rel}:${a.hreflang || ''}`] ||= []).push(a.href);
    }
    const ld = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
    const title = (h.match(/<title>([\s\S]*?)<\/title>/) || [])[1] ?? null;
    const h1 = (html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/) || [])[1]?.replace(/<[^>]+>/g, '').trim() ?? null;
    const links = new Set([...html.matchAll(/href="(\/[^"#?]*\.html|\/[a-z-]+\/)"/g)].map(m => m[1])).size;
    return { meta, ld, title, h1, links };
}

// v3 drops the "Catalogue" crumb; compare BreadcrumbList as if the old one never had it.
// Index crumbs v3 drops or adds by design: Catalogue and Cities go (both become redirects), Collections comes in.
const CRUMB_ROOTS = new Set(['Catalogue', 'Cities', 'Collections']);
function normalizeLd(ld) {
    return ld.map(block => {
        if (block['@type'] !== 'BreadcrumbList') return block;
        const items = block.itemListElement.filter(i => !CRUMB_ROOTS.has(i.name)).map((i, n) => ({ ...i, position: n + 1 }));
        return { ...block, itemListElement: items };
    });
}

// ONLY="<club ids>;<sticker ids>" limits the comparison to pages rendered in this run (older renders drift with the DB).
const DIRS = ['clubs', 'stickers', 'countries', 'cities'];
const only = process.env.ONLY ? Object.fromEntries(DIRS.map((d, i) => [d, new Set((process.env.ONLY.split(';')[i] || '').split(',').filter(Boolean))])) : null;
let fails = 0, checked = 0;
for (const dir of DIRS) {
    if (!existsSync(join(newRoot, dir))) continue;
    for (const f of readdirSync(join(newRoot, dir)).filter(f => /^[\w-]+\.html$/.test(f) && (!only || only[dir]?.has(f.replace('.html', ''))))) {
        const oldPath = join(oldRoot, dir, f);
        if (!existsSync(oldPath)) { console.log(`?  ${dir}/${f}: no old page to compare`); continue; }
        checked++;
        const o = extract(readFileSync(oldPath, 'utf-8')), n = extract(readFileSync(join(newRoot, dir, f), 'utf-8'));
        const errs = [];
        if (o.title !== n.title) errs.push(`title\n     old: ${o.title}\n     new: ${n.title}`);
        for (const k of new Set([...Object.keys(o.meta), ...Object.keys(n.meta)])) {
            if (!isDeepStrictEqual(o.meta[k], n.meta[k])) errs.push(`${k}\n     old: ${JSON.stringify(o.meta[k])}\n     new: ${JSON.stringify(n.meta[k])}`);
        }
        const ol = normalizeLd(o.ld), nl = normalizeLd(n.ld);
        if (ol.length !== nl.length) errs.push(`JSON-LD blocks: old ${ol.map(b => b['@type'])} new ${nl.map(b => b['@type'])}`);
        else ol.forEach((b, i) => { if (!isDeepStrictEqual(b, nl[i])) errs.push(`JSON-LD ${b['@type']}\n     old: ${JSON.stringify(b).slice(0, 400)}\n     new: ${JSON.stringify(nl[i]).slice(0, 400)}`); });
        if (EMOJI.test(n.h1 || '')) errs.push(`emoji in h1: ${n.h1}`);
        if (EMOJI.test(n.title || '')) errs.push(`emoji in title: ${n.title}`);
        const info = `h1 "${o.h1}" → "${n.h1}" · internal links ${o.links} → ${n.links}`;
        if (errs.length) { fails++; console.log(`✗  ${dir}/${f}  ${info}\n   - ${errs.join('\n   - ')}`); }
        else console.log(`✓  ${dir}/${f}  ${info}`);
    }
}
// Home (HOME=1): v3 drops FAQPage (no questions block on the page) and moves the SearchAction to /search.html?q=.
if (process.env.HOME_PAGE && existsSync(join(oldRoot, 'index.html')) && existsSync(join(newRoot, 'index.html'))) {
    checked++;
    const o = extract(readFileSync(join(oldRoot, 'index.html'), 'utf-8')), n = extract(readFileSync(join(newRoot, 'index.html'), 'utf-8'));
    const ol = o.ld.filter(b => b['@type'] !== 'FAQPage').map(b => b['@type'] === 'WebSite' ? { ...b, potentialAction: { ...b.potentialAction, target: 'https://stickerhunt.club/search.html?q={search_term_string}' } } : b);
    const errs = [];
    if (o.title !== n.title) errs.push(`title: ${o.title} → ${n.title}`);
    for (const k of new Set([...Object.keys(o.meta), ...Object.keys(n.meta)])) if (!isDeepStrictEqual(o.meta[k], n.meta[k])) errs.push(`${k}: ${JSON.stringify(o.meta[k])} → ${JSON.stringify(n.meta[k])}`);
    if (!isDeepStrictEqual(ol, n.ld)) errs.push(`JSON-LD: ${JSON.stringify(ol).slice(0, 300)} → ${JSON.stringify(n.ld).slice(0, 300)}`);
    if (errs.length) { fails++; console.log(`✗  index.html\n   - ${errs.join('\n   - ')}`); } else console.log(`✓  index.html  h1 "${o.h1}" → "${n.h1}" · internal links ${o.links} → ${n.links}`);
}
console.log(`\n${checked} compared, ${fails} with differences`);
process.exit(fails || !checked ? 1 : 0);
