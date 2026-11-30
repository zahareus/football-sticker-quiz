/**
 * Blog: content/blog/<slug>.md → blog/<slug>.html + blog/index.html (templates/v3, scripts/v3/pages.js).
 *   node scripts/generate-blog.js                 writes into the repo (blog/)
 *   node scripts/generate-blog.js --out preview-v3 --src scripts/v3/fixtures/blog
 * Posts with "draft: true" are skipped. Stickers named in a post must be approved, or the run fails (no half pages).
 * Pages of posts deleted from content/blog are removed from blog/.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, unlinkSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createSupabaseClient } from './seo-helpers.js';
import { parsePost, renderBlogPostV3, renderBlogListV3 } from './v3/pages.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SRC = join(ROOT, arg('--src', 'content/blog'));
const OUT = join(ROOT, arg('--out', '.'), 'blog');

const posts = (existsSync(SRC) ? readdirSync(SRC) : []).filter(f => f.endsWith('.md')).map(f => {
    const slug = f.slice(0, -3);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error(`bad slug "${slug}": lowercase letters, digits, hyphens`);
    return { slug, ...parsePost(readFileSync(join(SRC, f), 'utf-8')) };
}).filter(p => p.meta.draft !== 'true');

const ids = new Set();
for (const p of posts) {
    if (p.meta.cover) ids.add(Number(p.meta.cover));
    for (const m of p.body.matchAll(/^::: stickers ([\d ,]+)/gm)) m[1].split(/[ ,]+/).filter(Boolean).forEach(id => ids.add(Number(id)));
}
const sb = createSupabaseClient();
const { data: stickers, error } = ids.size
    ? await sb.from('stickers').select('id, club_id, image_url, location').in('id', [...ids]).eq('status', 'approved')
    : { data: [], error: null };
if (error) throw error;
const stickersById = new Map(stickers.map(s => [s.id, s]));
const clubIds = [...new Set(stickers.map(s => s.club_id).filter(Boolean))];
const { data: clubs, error: e2 } = clubIds.length ? await sb.from('clubs').select('id, name, country').in('id', clubIds) : { data: [], error: null };
if (e2) throw e2;
const clubsById = new Map(clubs.map(c => [c.id, c]));
for (const p of posts) {
    if (!p.meta.cover) throw new Error(`${p.slug}: "cover: <sticker id>" is required for a published post`); // tiles have no state without a photo
    p.cover = stickersById.get(Number(p.meta.cover));
    if (!p.cover) throw new Error(`${p.slug}: cover sticker ${p.meta.cover} not found or not approved`);
}

mkdirSync(OUT, { recursive: true });
const keep = new Set(['index.html']);
for (const post of posts) {
    writeFileSync(join(OUT, `${post.slug}.html`), renderBlogPostV3({ post, posts, stickersById, clubsById }));
    keep.add(`${post.slug}.html`);
}
writeFileSync(join(OUT, 'index.html'), renderBlogListV3({ posts }));
for (const f of readdirSync(OUT)) if (f.endsWith('.html') && !keep.has(f)) { unlinkSync(join(OUT, f)); console.log(`  - blog/${f} (post removed)`); }
console.log(`blog: ${posts.length} post(s) → ${OUT}`);
