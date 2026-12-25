// /c/<id> (vercel.json rewrite) → this function → c.html with the collection's own title, description and image in
// the meta tags, so a shared link previews as the collection (Telegram, Facebook, X do not run JS). The page itself is
// the same c.html; js/v3-people.js reads the id from the path. Private or missing collections get c.html untouched:
// the public key only sees public collections (RLS), so nothing private can leak into the tags.
export const config = { runtime: 'edge' };

const SB = 'https://rbmeslzlbsolkxnvesqb.supabase.co';
const KEY = 'sb_publishable_sGDiQzwEi3G1F3n0z_d67A_SlWdO1f-'; // public key, same as js/v3-app.js
const STICKERS = SB + '/storage/v1/object/public/stickers/';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
// same image as a sticker page's og:image (seo-helpers getOptimizedImageUrl): <path>_web.webp in the stickers bucket
const ogImage = u => (u && u.startsWith(STICKERS) ? u.replace(/%2F/gi, '/').replace(/\.[^./]+$/, '') + '_web.webp' : null);

export default async function handler(req) {
    const url = new URL(req.url);
    const id = url.searchParams.get('id') || '';
    const page = await fetch(new URL('/c.html', url));
    let html = await page.text();
    if (!/^\d{1,18}$/.test(id)) return send(html, 60);

    try {
        const r = await fetch(`${SB}/rest/v1/collections?select=id,name,description,profiles(display_name),collection_items(added_at,stickers(image_url))`
            + `&id=eq.${id}&is_private=eq.false&collection_items.order=added_at.desc&collection_items.limit=1`,
            { headers: { apikey: KEY, Authorization: 'Bearer ' + KEY } });
        const c = r.ok ? (await r.json())[0] : null;
        if (!c) return send(html, 60);
        const by = c.profiles?.display_name ? `by ${c.profiles.display_name}` : 'by a member';
        const title = `${c.name}: football stickers ${by} | StickerHunt`;
        const desc = (c.description || `A collection of football stickers found on the street, ${by}, on StickerHunt.`).slice(0, 300);
        const img = ogImage(c.collection_items?.[0]?.stickers?.image_url) || 'https://stickerhunt.club/metash.png';
        const canon = `https://stickerhunt.club/c/${c.id}`;
        // a function, not a string: in a string "$`" pastes the page so far, so a name full of them doubled the page each time
        const set = (re, value) => { html = html.replace(re, () => value); };
        set(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
        set(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(desc)}">`);
        set(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${canon}">`);
        set(/<meta property="og:url" content="[^"]*">/, `<meta property="og:url" content="${canon}">`);
        set(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${esc(title)}">`);
        set(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(desc)}">`);
        set(/<meta property="og:image" content="[^"]*">/, `<meta property="og:image" content="${esc(img)}">`);
        set(/<meta name="twitter:title" content="[^"]*">/, `<meta name="twitter:title" content="${esc(title)}">`);
        set(/<meta name="twitter:description" content="[^"]*">/, `<meta name="twitter:description" content="${esc(desc)}">`);
        set(/<meta name="twitter:image" content="[^"]*">/, `<meta name="twitter:image" content="${esc(img)}">`);
        return send(html, 60);
    } catch {
        return send(html, 30); // the database is down: the page still opens, with the generic preview
    }
}

function send(html, maxAge) {
    // noindex stays (SPEC Р3: people's collections are not indexed); the page is fresh within a minute of an edit
    return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': `public, max-age=0, s-maxage=${maxAge}` } });
}
