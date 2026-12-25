import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'fs';
import handler from '../api/c.js';

const page = readFileSync(new URL('../c.html', import.meta.url), 'utf8');
afterEach(() => vi.unstubAllGlobals());

const render = async (name, description = null) => {
    vi.stubGlobal('fetch', async url => String(url).includes('/c.html')
        ? new Response(page)
        : Response.json([{ id: 40, name, description, profiles: { display_name: 'Ann' }, collection_items: [] }]));
    return (await handler(new Request('https://x.test/c?id=40'))).text();
};

describe('/c/<id> preview tags', () => {
    it('keeps "$" sequences in a name and description as plain text', async () => {
        const html = await render('$`$`$` $& $1', '$`$`$` $\'');
        expect(html.length).toBeLessThan(page.length + 2000);
        expect(html).toContain('<title>$`$`$` $&amp; $1: football stickers by Ann | StickerHunt</title>');
        expect(html).toContain('<meta name="twitter:title" content="$`$`$` $&amp; $1: football stickers by Ann | StickerHunt">');
        expect(html).toContain('<meta property="og:description" content="$`$`$` $&#39;">');
    });
});
