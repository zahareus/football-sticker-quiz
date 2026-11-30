/**
 * StickerHunt 3.0 page renderer (templates/v3). Pure: data in, HTML out, no DB, no fs writes.
 *
 * Every writer (generate-single-sticker, regenerate-club-pages, ...) is meant to end up calling
 * these functions with data it already fetched, so there is one render path per page type
 * (SPEC §4). Until that switch the live generators keep the old templates.
 *
 * Head values (title, description, canonical, robots, OG, multilingual meta, JSON-LD) are copied
 * from scripts/generate-single-sticker.js @ 90bc2512b (generateStickerPage L672-757,
 * generateClubPage L804-881, generateSchemaJsonLd L250-297). The only intended difference is
 * the breadcrumb root: "Catalogue" is gone (Home → Country → Club → Sticker).
 * scripts/v3/seo-parity.js checks this against the live generators; run it before any repoint.
 */
import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import {
    getCountryName, getCountryFlag, getOptimizedImageUrl, getThumbnailUrl, getDetailImageUrl,
    cleanTrailingQuery, toLocalImg, toLocalImgAbs, stripEmoji, escapeHtml, replacePlaceholders,
    generateBreadcrumbSchema, cityOnly, stickerNoindexTag, selectTopRatedStickers,
    generateMultilingualAltText, stickerPageTitle, generateMultilingualMeta, jsonLdPayload, cityToSlug
} from '../seo-helpers.js';

const BASE_URL = 'https://stickerhunt.club';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TPL = join(ROOT, 'templates', 'v3');
export const PAGE_SIZE = 24; // grid cells per page, the "Add a sticker" tile included

const read = f => readFileSync(join(TPL, f), 'utf-8');
const CSS_VERSION = createHash('sha1').update(readFileSync(join(ROOT, 'v3.css'))).digest('hex').slice(0, 8);

// Partials are inlined before replacePlaceholders, so their {{…}} go through the same throw-on-leftover guard.
function loadPage(name) {
    return read(name)
        .replace('{{HEAD_COMMON}}', read('_head-common.html'))
        .replace('{{TOP}}', read('_top.html'))
        .replace('{{FOOT}}', read('_foot.html'));
}

// ─── small pieces ────────────────────────────────────────────────────────────

const ICON = {
    share: '<svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3v10M6 7l4-4 4 4"/><path d="M4 11v5h12v-5"/></svg>',
    crest: '<svg viewBox="0 0 48 56" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 4h40v24c0 12-8 20-20 24C12 48 4 40 4 28z"/><path d="M24 4v48M4 24h40"/></svg>',
    pin: '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M10 18s6-5.2 6-10A6 6 0 0 0 4 8c0 4.8 6 10 6 10z"/><circle cx="10" cy="8" r="2"/></svg>',
    plus: '<svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M10 4v12M4 10h12"/></svg>',
};

// Body text only: NFC folds combining accents (o + U+0301 → ó) into glyphs the font subset has. Head stays byte-equal to the old pages.
const nfc = s => String(s ?? '').normalize('NFC');
const plural = (n, word) => `${n.toLocaleString('en-GB')} ${word}${n === 1 ? '' : 's'}`; // body only; head keeps the old raw numbers
const flagSpan = code => `<span class="flag" aria-hidden="true">${getCountryFlag(code)}</span>`;
const shareButton = url => `<a class="btn btn--icon" href="${escapeHtml(url)}" data-action="share" aria-label="Share">${ICON.share}</a>`;
const cityName = location => (location || '').split(',')[0].trim();

function crumbs(items) { // [{text, url?, flag?}], last one is the current page
    const parts = items.map((it, i) => {
        const label = (it.flag ? flagSpan(it.flag) : '') + escapeHtml(nfc(it.text));
        return i === items.length - 1 ? `<span aria-current="page">${label}</span>` : `<a href="${escapeHtml(it.url)}">${label}</a>`;
    });
    return `<nav class="crumbs" aria-label="Breadcrumb">${parts.join('<span aria-hidden="true">/</span>')}</nav>`;
}

// ponytail: 300px thumbs only. The 1200w file is ~130 KB vs ~8 KB, 24 tiles a page; tiles are ~310px on a computer,
// so retina is slightly soft. Upgrade path: a 600w variant in optimize-images.js, then srcset 300w/600w.
function squareImg(imageUrl, alt) {
    if (!imageUrl) return '<span class="cover" aria-hidden="true"></span>'; // no photo: grey cell, captions stay (DESIGN 7b)
    return `<img src="${getThumbnailUrl(imageUrl)}" alt="${escapeHtml(alt)}" width="300" height="300" loading="lazy" decoding="async">`;
}

// Sticker tile: photo; row 1 club with flag (or "Club unknown"); row 2 city (country when the city is unknown).
export function stickerTile(s, club) {
    const name = club ? nfc(stripEmoji(club.name)) : 'Club unknown';
    const where = nfc(cityName(s.location)) || (club ? getCountryName(club.country) : '');
    const alt = `${name} sticker #${s.id}${cityName(s.location) ? `, ${cityName(s.location)}` : ''}`;
    return `<li><a class="tile" href="/stickers/${s.id}.html">${squareImg(s.image_url, alt)}<span class="t1">${club ? flagSpan(club.country) : ''}${escapeHtml(name)}</span><span class="t2">${escapeHtml(where)}</span></a></li>`;
}

// Collection card: 3:2 collage of the three newest stickers + the collection icon.
function collectionCard({ url, title, line, stickers, icon, flag }) {
    const img = (s, cls = '') => s?.image_url ? `<img${cls} src="${getThumbnailUrl(s.image_url)}" alt="" width="300" height="300" loading="lazy" decoding="async">` : '<i></i>';
    const [a, b, c] = stickers;
    const badge = icon === 'flag' ? `<span class="col-flag" aria-hidden="true">${getCountryFlag(flag)}</span>` : `<span class="col-flag col-crest" aria-hidden="true">${ICON[icon]}</span>`;
    return `<li><a class="cc" href="${escapeHtml(url)}"><span class="cover cover--col">${img(a)}<span class="col-s">${img(b)}${img(c)}</span>${badge}</span><span class="t1">${title}</span><span class="t2">${escapeHtml(line)}</span></a></li>`;
}

const addTile = href => `<li><a class="tile" href="${escapeHtml(href)}"><span class="cover cover--empty">${ICON.plus}</span><span class="t1">Add a sticker</span><span class="t2">Found one? Add it here</span></a></li>`;

function listRow({ url, ico, name, label, line, followKey }) { // label: plain name, so several "Follow" links stay distinguishable
    return `<li><a class="prow" href="${escapeHtml(url)}">${ico}<span><b>${name}</b><small>${escapeHtml(line)}</small></span></a><a class="btn btn--sm" href="/me.html" data-action="follow" data-key="${escapeHtml(followKey)}" aria-label="Follow ${escapeHtml(label)}">Follow</a></li>`;
}

// First, last, current ± 1; null marks a gap. 56 pages → 1 … 4 5 6 … 56 instead of eight rows of numbers.
export function pagerNumbers(page, pages) {
    const keep = [...new Set([1, page - 1, page, page + 1, pages])].filter(n => n >= 1 && n <= pages).sort((a, b) => a - b);
    return keep.flatMap((n, i) => (i && n - keep[i - 1] > 1 ? [null, n] : [n]));
}

// Longest prefix of whole sentences within maxLen (DESIGN 7b: cut at a sentence, at generation time).
export function trimToSentences(text, maxLen = 320) {
    const t = (text || '').replace(/\s+/g, ' ').trim();
    if (t.length <= maxLen) return t;
    // A boundary is end punctuation + space + a capital: "F.C. is" never splits, so no text is lost.
    const sentences = t.split(/(?<=[.!?])\s+(?=[\p{Lu}"“(])/u);
    let out = '';
    for (const s of sentences) { if ((out ? out + ' ' + s : s).length > maxLen) break; out = out ? out + ' ' + s : s; }
    return out || t.slice(0, maxLen).replace(/\s+\S*$/, '') + '…';
}

function common(extra) {
    return { CSS_VERSION, NOINDEX_TAG: '', SHARE_BUTTON: shareButton(extra.CANONICAL_URL), ...extra };
}

// ─── sticker page ────────────────────────────────────────────────────────────

/**
 * ctx: { sticker, club, wiki, clubStickers, cityStickers, countryStickers, clubsById, cityPage }
 *   clubStickers: approved stickers of the club (id, image_url, location)
 *   cityStickers: approved stickers with the same `location`, this one excluded
 *   countryStickers: approved stickers of the country (id, club_id, image_url, location)
 *   clubsById: Map club_id → club for every club referenced above
 *   cityPage: slug of an existing /cities/<slug>.html, or null
 */
export function renderStickerV3(ctx) {
    const { sticker, club, wiki } = ctx;
    // ── head: copied from generateStickerPage ──
    const countryName = getCountryName(club.country);
    const clubNameClean = stripEmoji(club.name);
    const pageTitleRaw = stickerPageTitle(clubNameClean, sticker.id);
    const metaDescriptionRaw = `Football sticker #${sticker.id} from ${clubNameClean}, ${countryName}. Can you identify this ${clubNameClean} sticker? Browse our collection.`;
    const canonicalUrl = `${BASE_URL}/stickers/${sticker.id}.html`;
    const addedDateIso = sticker.added_at
        ? new Date(sticker.added_at).toISOString().slice(0, 10)
        : (sticker.created_at ? new Date(sticker.created_at).toISOString().slice(0, 10) : '');
    const imageAltText = generateMultilingualAltText({
        clubName: clubNameClean, stickerId: sticker.id, countryCode: club.country, countryName,
        cityName: sticker.location ? sticker.location.trim() : null, league: wiki?.league
    });
    const imageSchema = {
        "@context": "https://schema.org", "@type": "ImageObject",
        "name": `${club.name} Sticker #${sticker.id}`, "description": metaDescriptionRaw,
        "contentUrl": toLocalImgAbs(getDetailImageUrl(sticker.image_url)),
        "thumbnailUrl": toLocalImgAbs(getThumbnailUrl(sticker.image_url)),
        "width": 1200, "height": 1200, "encodingFormat": "image/webp", "url": canonicalUrl,
        "datePublished": addedDateIso || undefined,
        "license": "https://stickerhunt.club/terms.html", "acquireLicensePage": "https://stickerhunt.club/about.html",
        "creator": { "@type": "Organization", "name": "StickerHunt", "url": "https://stickerhunt.club" },
        "copyrightHolder": { "@type": "Organization", "name": "StickerHunt" },
        "creditText": "StickerHunt", "copyrightNotice": "© 2026 StickerHunt",
        "caption": imageAltText, "representativeOfPage": true
    };
    const countryUrl = `/countries/${club.country.toUpperCase()}.html`, clubUrl = `/clubs/${club.id}.html`;

    // ── body ──
    const city = cityName(sticker.location);
    const found = sticker.found ? new Date(sticker.found).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : '';
    const foundLine = sticker.location && found ? `Found in ${sticker.location.trim()}, in ${found}`
        : sticker.location ? `Found in ${sticker.location.trim()}` : found ? `Found in ${found}` : '';

    const rows = [listRow({
        url: clubUrl, ico: club.icon_url ? `<img src="${escapeHtml(club.icon_url)}" alt="">` : `<span class="ico">${ICON.crest}</span>`,
        name: flagSpan(club.country) + escapeHtml(nfc(clubNameClean)), label: nfc(clubNameClean), line: `Club, ${plural(ctx.clubStickers.length, 'sticker')}`, followKey: `club:${club.id}`
    })];
    if (city && ctx.cityPage) rows.push(listRow({
        url: `/cities/${ctx.cityPage}.html`, ico: `<span class="ico">${ICON.pin}</span>`, name: escapeHtml(nfc(city)), label: nfc(city),
        line: `City, ${plural(ctx.cityStickers.length + 1, 'sticker')}`, followKey: `city:${ctx.cityPage}`
    }));
    rows.push(listRow({
        url: countryUrl, ico: `<span class="ico" aria-hidden="true">${getCountryFlag(club.country)}</span>`, name: escapeHtml(countryName), label: countryName,
        line: `Country, ${plural(ctx.countryStickers.length, 'sticker')}`, followKey: `country:${club.country.toUpperCase()}`
    }));

    // Similar (12): up to 4 from the club, 4 from the city, the rest from other clubs of the country (one per club),
    // then topped up from anything left. Caps keep every sticker of a big club from linking to the same 12.
    const seen = new Set([sticker.id]), similar = [];
    const take = (list, cap, ok = () => true) => { let n = 0; for (const s of list) {
        if (similar.length >= 12 || n >= cap) return;
        if (seen.has(s.id) || !s.image_url || !ok(s)) continue;
        seen.add(s.id); similar.push(s); n++; } };
    const clubNewest = ctx.clubStickers.slice().reverse(), countryNewest = ctx.countryStickers.slice().reverse();
    const clubsUsed = new Set([club.id]);
    take(clubNewest, 4);
    take(ctx.cityStickers.slice().reverse(), 4, s => s.club_id !== club.id);
    take(countryNewest, 12, s => !clubsUsed.has(s.club_id) && clubsUsed.add(s.club_id));
    take([...clubNewest, ...countryNewest], 12);

    return replacePlaceholders(loadPage('sticker.html'), common({
        PAGE_TITLE: escapeHtml(pageTitleRaw), META_DESCRIPTION: escapeHtml(metaDescriptionRaw), CANONICAL_URL: canonicalUrl,
        NOINDEX_TAG: stickerNoindexTag(sticker),
        OG_IMAGE: cleanTrailingQuery(getOptimizedImageUrl(sticker.image_url)),
        MULTILINGUAL_META: generateMultilingualMeta({ type: 'sticker', countryCode: club.country, vars: { club: clubNameClean, id: sticker.id, country: countryName } }),
        IMAGE_SCHEMA: `<script type="application/ld+json">\n    ${jsonLdPayload(imageSchema, '    ')}\n    </script>`,
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([
            { text: countryName, url: countryUrl }, { text: club.name, url: clubUrl },
            { text: `Sticker #${sticker.id}`, url: `/stickers/${sticker.id}.html` }
        ]),
        LCP_PRELOAD: `<link rel="preload" as="image" href="${toLocalImg(getDetailImageUrl(sticker.image_url))}" fetchpriority="high">`,
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, { text: countryName, url: countryUrl }, { text: clubNameClean, url: clubUrl, flag: club.country }, { text: `Sticker ${sticker.id}` }]),
        IMAGE_URL_LOCAL: toLocalImg(getDetailImageUrl(sticker.image_url)), IMAGE_ALT: escapeHtml(imageAltText),
        STICKER_ID: sticker.id, CLUB_HEADING: escapeHtml(nfc(clubNameClean)), // no flag emoji in h1 (CLS, Iron Rule 4)
        FOUND_LINE: foundLine ? `<p>${escapeHtml(nfc(foundLine))}</p>` : '',
        COLLECTION_ROWS: rows.join(''),
        SIMILAR_TILES: similar.map(s => stickerTile(s, ctx.clubsById.get(s.club_id) || (s.club_id === club.id ? club : null))).join(''),
    }));
}

// ─── club page ───────────────────────────────────────────────────────────────

function clubSchemaJsonLd(club, stickers, canonicalUrl, metaDescription, pageTitle, wiki) { // = generateSchemaJsonLd
    const topStickers = selectTopRatedStickers(stickers, 3);
    const schema = {
        "@context": "https://schema.org", "@type": "CollectionPage", "name": pageTitle, "description": metaDescription, "url": canonicalUrl,
        "about": { "@type": "SportsTeam", "name": stripEmoji(club.name), "sport": "Association football" },
        "isPartOf": { "@type": "WebSite", "name": "StickerHunt", "url": "https://stickerhunt.club" }
    };
    if (wiki) {
        if (wiki.founded) schema.about.foundingDate = wiki.founded;
        if (wiki.website) schema.about.url = wiki.website;
        if (wiki.stadium) {
            schema.about.location = { "@type": "StadiumOrArena", "name": wiki.stadium };
            if (wiki.capacity) schema.about.location.maximumAttendeeCapacity = parseInt(String(wiki.capacity).replace(/[^0-9]/g, ''));
        }
        if (wiki.league) schema.about.memberOf = { "@type": "SportsOrganization", "name": wiki.league };
    }
    if (topStickers.length > 0) {
        schema.image = topStickers.map(s => ({
            "@type": "ImageObject",
            "contentUrl": cleanTrailingQuery(getOptimizedImageUrl(s.image_url)),
            "thumbnailUrl": cleanTrailingQuery(getThumbnailUrl(s.image_url))
        }));
    }
    return `<script type="application/ld+json">\n    ${jsonLdPayload(schema, '    ')}\n    </script>`;
}

/**
 * ctx: { club, wiki, stickers (approved, any order), countryStickers (approved, with club_id),
 *        countryClubs (clubs of the country), page (1-based) }
 */
export function renderClubV3(ctx) {
    const { club, wiki, stickers } = ctx;
    const page = ctx.page || 1;
    // ── head: copied from generateClubPage ──
    const countryName = getCountryName(club.country);
    const clubNameClean = stripEmoji(club.name);
    const stickerCount = stickers.length;
    const stickerWord = stickerCount !== 1 ? 'stickers' : 'sticker';
    const cityPartRaw = club.city ? ` from ${cityOnly(club.city)},` : ' from';
    const pageTitleRaw = `${clubNameClean} Stickers — ${stickerCount} ${stickerWord.charAt(0).toUpperCase() + stickerWord.slice(1)} | StickerHunt`;
    const metaDescriptionRaw = `${clubNameClean} —${cityPartRaw} ${countryName}. ${stickerCount} football ${stickerWord} found on streets. Can you identify them? Browse the collection at StickerHunt.`;
    const topStickers = selectTopRatedStickers(stickers, 3);
    const ogImage = topStickers.length > 0 ? cleanTrailingQuery(getOptimizedImageUrl(topStickers[0].image_url)) : 'https://stickerhunt.club/metash.png';
    const countryUrl = `/countries/${club.country.toUpperCase()}.html`;

    // ── body ──
    // Page 1: the add tile + 23 newest; page n ≥ 2: the next 24, no add tile, no Related (no duplicate blocks).
    const newest = stickers.slice().sort((a, b) => b.id - a.id);
    const pages = clubPageCount(newest.length);
    const from = page === 1 ? 0 : PAGE_SIZE - 1 + (page - 2) * PAGE_SIZE;
    const shown = newest.slice(from, page === 1 ? PAGE_SIZE - 1 : from + PAGE_SIZE);
    const pageUrl = n => `/clubs/${club.id}${n === 1 ? '' : '/' + n}.html`;
    // Page 1 head = old generator, byte for byte. Pages ≥ 2: self-canonical, indexable, "Page n of m" in title and description.
    const canonicalUrl = BASE_URL + pageUrl(page);
    const pageSuffix = page === 1 ? '' : ` Page ${page} of ${pages}.`;
    const titleRaw = page === 1 ? pageTitleRaw : pageTitleRaw.replace(' | StickerHunt', `, Page ${page} of ${pages} | StickerHunt`);
    const descriptionRaw = metaDescriptionRaw + pageSuffix;
    // Wikipedia intros open with pronunciation in brackets: "Feyenoord ([ˈfɛiənoːrt]) is…". Drop any (…) that holds [IPA].
    const about = trimToSentences((club.description || wiki?.intro || '').replace(/\s*\([^()]*\[[^\]]*\][^()]*\)/g, ''));

    // Related: the country, then the biggest clubs of the same country (one row: 2 on phones, 4 on computers).
    const byClub = new Map();
    for (const s of ctx.countryStickers.slice().sort((a, b) => b.id - a.id)) {
        if (!byClub.has(s.club_id)) byClub.set(s.club_id, []);
        byClub.get(s.club_id).push(s);
    }
    const related = [collectionCard({
        url: countryUrl, title: escapeHtml(countryName), line: `Country, ${plural(ctx.countryStickers.length, 'sticker')}`,
        stickers: ctx.countryStickers.slice().sort((a, b) => b.id - a.id), icon: 'flag', flag: club.country
    })];
    ctx.countryClubs
        .filter(c => c.id !== club.id && byClub.has(c.id))
        .sort((a, b) => byClub.get(b.id).length - byClub.get(a.id).length || a.id - b.id)
        .slice(0, 5)
        .forEach(c => related.push(collectionCard({
            url: `/clubs/${c.id}.html`, title: flagSpan(c.country) + escapeHtml(nfc(stripEmoji(c.name))),
            line: `Club, ${plural(byClub.get(c.id).length, 'sticker')}`, stickers: byClub.get(c.id), icon: 'crest'
        })));

    // Numbered pages are for search engines and no-JS readers. The feed script (not built yet) hides this nav
    // and shows the "More stickers load as you scroll" line instead, so visitors see the mockup, not a pager.
    const pager = pages > 1
        ? `<nav class="pager" data-pager aria-label="Pages">${pagerNumbers(page, pages)
            .map(n => n === null ? '<span aria-hidden="true">…</span>' : n === page ? `<span aria-current="page">${n}</span>` : `<a href="${pageUrl(n)}">${n}</a>`).join('')}</nav>`
        : '';

    return replacePlaceholders(loadPage('club.html'), common({
        PAGE_TITLE: escapeHtml(titleRaw), META_DESCRIPTION: escapeHtml(descriptionRaw), CANONICAL_URL: canonicalUrl,
        OG_IMAGE: ogImage,
        MULTILINGUAL_META: page === 1 ? generateMultilingualMeta({ type: 'club', countryCode: club.country, vars: { club: clubNameClean, count: stickerCount, country: countryName } }) : '',
        SCHEMA_JSON_LD: clubSchemaJsonLd(club, stickers, canonicalUrl, descriptionRaw, titleRaw, wiki),
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: countryName, url: countryUrl }, { text: club.name, url: `/clubs/${club.id}.html` },
            ...(page === 1 ? [] : [{ text: `Page ${page}`, url: pageUrl(page) }])]),
        LCP_PRELOAD: '',
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, { text: countryName, url: countryUrl },
            ...(page === 1 ? [{ text: clubNameClean, flag: club.country }] : [{ text: clubNameClean, url: pageUrl(1), flag: club.country }, { text: `Page ${page}` }])]),
        HEAD_ICON: club.icon_url
            ? `<span class="cover cover--icon"><img src="${escapeHtml(club.icon_url)}" alt=""></span>`
            : `<span class="cover cover--icon" aria-hidden="true">${ICON.crest}</span>`,
        CLUB_ID: club.id, CLUB_NAME: escapeHtml(nfc(clubNameClean)), // no flag emoji in h1 (CLS, Iron Rule 4)
        COUNT_LINE: plural(stickerCount, 'sticker'),
        ABOUT: about ? `<div class="chead-body"><p class="about">${escapeHtml(nfc(about))}</p></div>` : '',
        RELATED: page === 1 && related.length > 1
            ? `<section aria-labelledby="c-rel"><div class="head"><h2 id="c-rel">Related</h2><a href="${countryUrl}">See all</a></div><ul class="grid grid--c grid--row">${related.join('')}</ul></section>`
            : '',
        ADD_TILE: page === 1 ? addTile(`/add.html?club=${club.id}`) : '',
        STICKER_TILES: shown.map(s => stickerTile(s, club)).join(''),
        PAGER: pager,
    }));
}

export const clubPageCount = n => 1 + Math.ceil(Math.max(0, n - (PAGE_SIZE - 1)) / PAGE_SIZE);

/** Every page of a club: [{ path: 'clubs/<id>.html' | 'clubs/<id>/<n>.html', html }]. Writers also delete clubs/<id>/<n>.html above the last page. */
export function renderClubPagesV3(ctx) {
    const pages = clubPageCount(ctx.stickers.length);
    return Array.from({ length: pages }, (_, i) => ({
        path: i === 0 ? `clubs/${ctx.club.id}.html` : `clubs/${ctx.club.id}/${i + 1}.html`,
        html: renderClubV3({ ...ctx, page: i + 1 }),
    }));
}

export { cityToSlug };
