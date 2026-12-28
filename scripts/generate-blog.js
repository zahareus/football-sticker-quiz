/**
 * Blog: content/blog/<slug>.md → blog/<slug>.html + blog/index.html (templates/v3, scripts/v3/pages.js).
 *   node scripts/generate-blog.js                 writes into the repo (blog/)
 *   node scripts/generate-blog.js --out preview-v3 --src scripts/v3/fixtures/blog
 * Posts with "draft: true" are skipped. A post with a future date is checked like the rest but not written
 * until its time (scripts/blog-due.js starts that run); a page that already exists is never taken down by a date. Stickers named in a post must be approved, or the run fails (no half pages).
 * Pages of posts deleted from content/blog are removed from blog/.
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync, unlinkSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { createSupabaseClient } from './seo-helpers.js';
import { parsePost, isDue, renderBlogPostV3, renderBlogListV3, PHOTO_SRC } from './v3/pages.js';
import sharp from 'sharp';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const SRC = join(ROOT, arg('--src', 'content/blog'));
const OUT = join(ROOT, arg('--out', '.'), 'blog');

const posts = (existsSync(SRC) ? readdirSync(SRC) : []).filter(f => f.endsWith('.md')).map(f => {
    const slug = f.slice(0, -3);
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error(`bad slug "${slug}": lowercase letters, digits, hyphens`);
    return { slug, ...parsePost(readFileSync(join(SRC, f), 'utf-8')) };
}).filter(p => p.meta.draft !== 'true');
const live = posts.filter(p => isDue(p.meta) || existsSync(join(OUT, `${p.slug}.html`)));

const ids = new Set();
for (const p of posts) {
    if (p.meta.cover) ids.add(Number(p.meta.cover));
    for (const m of p.body.matchAll(/^::: stickers ([\d ,]+)/gm)) m[1].split(/[ ,]+/).filter(Boolean).forEach(id => ids.add(Number(id)));
}
const sb = createSupabaseClient();
const { data: stickers, error } = ids.size
    ? await sb.from('stickers').select('id, club_id, image_url, location, found, author_id, city_slug').in('id', [...ids]).eq('status', 'approved')
    : { data: [], error: null };
if (error) throw error;
const stickersById = new Map(stickers.map(s => [s.id, s]));
const clubIds = [...new Set(stickers.map(s => s.club_id).filter(Boolean))];
const { data: clubs, error: e2 } = clubIds.length ? await sb.from('clubs').select('id, name, country, icon_url').in('id', clubIds) : { data: [], error: null };
if (e2) throw e2;
const clubsById = new Map(clubs.map(c => [c.id, c]));
for (const p of posts) {
    if (!p.meta.cover) throw new Error(`${p.slug}: "cover: <sticker id>" is required for a published post`); // tiles have no state without a photo
    p.cover = stickersById.get(Number(p.meta.cover));
    if (!p.cover) throw new Error(`${p.slug}: cover sticker ${p.meta.cover} not found or not approved`);
}

// "In this post": the cover sticker's collections with their counts, as on the sticker page (approved only).
const count = async q => { const { count: n, error: e } = await q.eq('status', 'approved'); if (e) throw e; return n; };
const head = () => sb.from('stickers').select('id', { count: 'exact', head: true });
for (const p of posts) {
    const s = p.cover, club = clubsById.get(s.club_id) || null;
    let author = null;
    if (s.author_id) {
        const { data, error: e3 } = await sb.from('profiles').select('id, display_name, avatar_url').eq('id', s.author_id).maybeSingle();
        if (e3) throw e3;
        if (data) author = { ...data, count: await count(head().eq('author_id', s.author_id)) };
    }
    p.inPost = {
        sticker: s, club, author,
        cityPage: s.city_slug && existsSync(join(ROOT, 'cities', `${s.city_slug}.html`)) ? s.city_slug : null, // as the sticker page
        clubCount: club ? await count(head().eq('club_id', club.id)) : 0,
        cityCount: s.location ? await count(head().eq('location', s.location)) : 0, // same rule as the sticker page: same `location`
        countryCount: club ? await count(sb.from('stickers').select('id, clubs!inner(country)', { count: 'exact', head: true }).eq('clubs.country', club.country)) : 0,
    };
}

// "::: photo /blog/img/x.webp | caption": sizes from the files (in the repo's blog/img/, committed with the post).
const photos = new Map();
for (const p of posts) for (const m of p.body.matchAll(/^::: photo (\S+)/gm)) {
    const src = m[1];
    if (!PHOTO_SRC.test(src) || !existsSync(join(ROOT, src))) throw new Error(`${p.slug}: photo ${src} must be /blog/img/<name>.webp|jpg|png and exist`);
    const { width, height } = await sharp(join(ROOT, src)).metadata();
    photos.set(src, { width, height });
}

mkdirSync(OUT, { recursive: true });
const keep = new Set(['index.html']);
for (const post of posts) {
    const html = renderBlogPostV3({ post, posts: live, stickersById, clubsById, inPost: post.inPost, photos }); // a waiting post too: its errors show now, not on the day
    if (!live.includes(post)) continue;
    writeFileSync(join(OUT, `${post.slug}.html`), html);
    keep.add(`${post.slug}.html`);
}
writeFileSync(join(OUT, 'index.html'), renderBlogListV3({ posts: live }));
for (const f of readdirSync(OUT)) if (f.endsWith('.html') && !keep.has(f)) { unlinkSync(join(OUT, f)); console.log(`  - blog/${f} (post removed)`); }
console.log(`blog: ${live.length} post(s), ${posts.length - live.length} waiting → ${OUT}`);
