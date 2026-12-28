// Blog (16.12.2026): home block (variant A), "In this post", sticker strips.
import { describe, it, expect } from 'vitest';
import { renderHomeV3, renderBlogPostV3, parsePost, mdToHtml, isDue } from '../scripts/v3/pages.js';

const club = { id: 1, name: '🇩🇪 Test FC', country: 'DEU', icon_url: null };
const sticker = (id, extra = {}) => ({ id, club_id: 1, image_url: `https://example.com/s${id}.jpg`, location: 'Munich, Germany', found: '2025-08-01', clubs: club, ...extra });
const post = (slug, date, cover) => ({ slug, ...parsePost(`---\ntitle: Post ${slug}\nlead: Lead ${slug}\ndate: ${date}\ncover: ${cover}\n---\nText.`), cover: sticker(cover) });
const home = posts => renderHomeV3({ stickers: [1, 2, 3, 4, 5, 6].flatMap(c => [sticker(9 + c, { club_id: c }), sticker(30 + c, { club_id: c })]).concat(sticker(20, { club_id: null, clubs: null })), clubs: [club], cityPages: new Set(), posts });

describe('home: Blog block', () => {
    it('is absent without posts', () => {
        expect(home([])).not.toContain('h-blog');
    });
    it('shows the three newest posts, between Help identify and Newest', () => {
        const html = home([post('a', '2026-12-01', 10), post('b', '2026-12-03', 10), post('c', '2026-12-02', 10), post('d', '2026-11-01', 10)]);
        const idf = html.indexOf('id="h-idf"'), blog = html.indexOf('id="h-blog"'), fresh = html.indexOf('id="h-new"');
        expect(idf).toBeGreaterThan(-1);
        expect(blog).toBeGreaterThan(idf);
        expect(fresh).toBeGreaterThan(blog);
        const hrefs = [...html.slice(blog, fresh).matchAll(/href="\/blog\/([a-z]+)\.html"/g)].map(m => m[1]);
        expect(hrefs).toEqual(['b', 'c', 'a']);
    });
    it('orders same-day posts by time, newest first', () => {
        const at = (slug, time) => { const p = post(slug, '2026-12-16', 10); p.meta.time = time; return p; };
        const html = home([at('a', '23:14'), at('c', '23:50'), at('b', '23:30')]);
        const hrefs = [...html.slice(html.indexOf('id="h-blog"'), html.indexOf('id="h-new"')).matchAll(/href="\/blog\/([a-z]+)\.html"/g)].map(m => m[1]);
        expect(hrefs).toEqual(['c', 'b', 'a']);
    });
});

describe('scheduled post', () => {
    it('waits for its date and time in Madrid', () => {
        const meta = { date: '2027-02-02', time: '00:05' };
        expect(isDue(meta, new Date('2027-02-01T23:04:00Z'))).toBe(false);
        expect(isDue(meta, new Date('2027-02-01T23:05:00Z'))).toBe(true);
        expect(isDue({ date: '2027-07-02' }, new Date('2027-07-01T22:00:00Z'))).toBe(true); // summer time, no time field
    });
});

describe('post', () => {
    it('a sticker strip is a grid of tiles with a caption', () => {
        const html = mdToHtml('::: stickers 10 | Caption', new Map([[10, sticker(10)]]), new Map([[1, club]]));
        expect(html).toContain('<ul class="grid grid--3">');
        expect(html).toContain('<figcaption>Caption</figcaption>');
    });
    it('"In this post" lists the sticker, its collections and the hunter', () => {
        const p = post('a', '2026-12-01', 10);
        const html = renderBlogPostV3({ post: p, posts: [p], stickersById: new Map([[10, sticker(10)]]), clubsById: new Map([[1, club]]),
            inPost: { sticker: sticker(10), club, cityPage: 'munich', clubCount: 3, cityCount: 5, countryCount: 7, author: { id: 'u1', display_name: 'Lena Fischer', count: 2 } } });
        const block = html.slice(html.indexOf('id="p-in"'));
        for (const t of ['/stickers/10.html', 'Club, 3 stickers', 'City, 5 stickers', 'Country, 7 stickers', 'Member, 2 stickers']) expect(block).toContain(t);
        expect(html).not.toMatch(/\{\{[A-Z_]+\}\}/);
    });
    it('the hunter row shows the avatar, or initials without one', () => {
        const p = post('a', '2026-12-01', 10);
        const render = author => renderBlogPostV3({ post: p, posts: [p], stickersById: new Map([[10, sticker(10)]]), clubsById: new Map([[1, club]]),
            inPost: { sticker: sticker(10), club, clubCount: 1, countryCount: 1, author } });
        expect(render({ id: 'u1', display_name: 'Lena Fischer', count: 2, avatar_url: 'https://lh3.googleusercontent.com/a.jpg' })).toContain('<img class="ini" src="https://lh3.googleusercontent.com/a.jpg"');
        expect(render({ id: 'u1', display_name: 'Lena Fischer', count: 2, avatar_url: 'https://evil.example/a.jpg' })).toContain('>LF</span>');
        const none = render({ id: 'u1', display_name: 'Lena Fischer', count: 2, avatar_url: 'javascript:alert(1)' });
        expect(none).toContain('>LF</span>');
        expect(none).not.toContain('javascript:');
    });
    it('no "In this post" without data', () => {
        const p = post('a', '2026-12-01', 10);
        expect(renderBlogPostV3({ post: p, posts: [p], stickersById: new Map(), clubsById: new Map() })).not.toContain('id="p-in"');
    });
});

describe('post: ::: photo', () => {
    const photos = new Map([['/blog/img/a-b.webp', { width: 800, height: 600 }]]);
    it('renders a figure with size, lazy load and caption', () => {
        const html = mdToHtml('::: photo /blog/img/a-b.webp | A [link](/x) caption', new Map(), new Map(), photos);
        expect(html).toContain('<img src="/blog/img/a-b.webp" alt="A link caption" width="800" height="600" loading="lazy"');
        expect(html).toContain('<figcaption>');
    });
    it('throws on an unknown or outside photo', () => {
        expect(() => mdToHtml('::: photo /blog/img/nope.webp | x', new Map(), new Map(), photos)).toThrow();
        expect(() => mdToHtml('::: photo https://evil.example/a.webp | x', new Map(), new Map(), photos)).toThrow();
    });
});
