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
    generateMultilingualAltText, stickerPageTitle, countryPageTitle, generateMultilingualMeta, jsonLdPayload, cityToSlug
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
const OWN_ICON = /^https:\/\/rbmeslzlbsolkxnvesqb\.supabase\.co\/storage\/v1\/object\/public\/stickers\/icons\//;
const OWN_ICON_ANY = OWN_ICON;
function collectionCard({ url, title, line, stickers, icon, flag, iconUrl }) {
    const img = (s, cls = '') => s?.image_url ? `<img${cls} src="${getThumbnailUrl(s.image_url)}" alt="" width="300" height="300" loading="lazy" decoding="async">` : '<i></i>';
    const [a, b, c] = stickers;
    // club crest / city coat of arms (30.11) when there is one, else the generic icon
    const badge = icon !== 'flag' && OWN_ICON.test(iconUrl || '') ? `<span class="col-flag col-crest" aria-hidden="true"><img src="${escapeHtml(iconUrl)}" alt="" width="28" height="28" loading="lazy"></span>`
        : icon === 'flag' ? `<span class="col-flag" aria-hidden="true">${getCountryFlag(flag)}</span>` : `<span class="col-flag col-crest" aria-hidden="true">${ICON[icon]}</span>`;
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
    if (!ctx.club) return renderUnknownStickerV3(ctx); // club_id IS NULL: same URL, "Which club is this?" (SPEC §4)
    const { sticker, club, wiki } = ctx;
    // ── head: copied from generateStickerPage ──
    const countryName = getCountryName(club.country);
    const clubNameClean = stripEmoji(club.name);
    const pageTitleRaw = stickerPageTitle(clubNameClean, sticker.id);
    const metaDescriptionRaw = `Football sticker #${sticker.id} from ${clubNameClean}, ${countryName}, found on the street. More ${clubNameClean} stickers in the StickerHunt collection.`; // no quiz wording since 22.12.2026: quizzes are off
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
        url: clubUrl, ico: club.icon_url ? `<img class="crest" src="${escapeHtml(club.icon_url)}" alt="">` : `<span class="ico">${ICON.crest}</span>`,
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

    // "More from <club>" (Victor 30.11): the club's newest other stickers, 8 (or 4, so rows stay full), "See all" -> club.
    // Then Similar (12): up to 4 from the city, the rest from other clubs of the country (one per club), topped up from
    // anything left. Caps keep every sticker of a big club from linking to the same 12.
    const seen = new Set([sticker.id]), similar = [];
    const clubNewest = ctx.clubStickers.slice().reverse(), countryNewest = ctx.countryStickers.slice().reverse();
    const clubOthers = clubNewest.filter(s => s.id !== sticker.id && s.image_url);
    const more = clubOthers.slice(0, clubOthers.length >= 8 ? 8 : clubOthers.length >= 4 ? 4 : clubOthers.length);
    more.forEach(s => seen.add(s.id));
    const take = (list, cap, ok = () => true) => { let n = 0; for (const s of list) {
        if (similar.length >= 12 || n >= cap) return;
        if (seen.has(s.id) || !s.image_url || !ok(s)) continue;
        seen.add(s.id); similar.push(s); n++; } };
    const clubsUsed = new Set([club.id]);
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
        FOUND_LINE: foundAndHunter(foundLine, ctx.author),
        COLLECTION_ROWS: rows.join(''),
        CLUB_MORE: more.length ? `<section aria-labelledby="s-club"><div class="head"><h2 id="s-club">More from ${escapeHtml(nfc(clubNameClean))}</h2><a href="${clubUrl}">See all</a></div><ul class="grid"${more.length < 4 ? ' data-short="1"' : ''}>${more.map(s => stickerTile(s, club)).join('')}</ul></section>` : '',
        SIMILAR_TILES: similar.map(s => stickerTile(s, ctx.clubsById.get(s.club_id) || (s.club_id === club.id ? club : null))).join(''),
    }));
}

// "Found in Lisbon, in May 2025. Hunted by Tiago Lobo." (DESIGN.md §2: always "Hunted by")
function foundAndHunter(foundLine, author) {
    const found = foundLine ? escapeHtml(nfc(foundLine)) : '';
    if (!author?.display_name) return found ? `<p>${found}</p>` : '';
    const who = escapeHtml(nfc(author.display_name));
    const by = author.id ? `<a href="/u.html?id=${encodeURIComponent(author.id)}">${who}</a>` : who;
    return `<p>${found ? `${found}. ` : ''}Hunted by ${by}.</p>`;
}

// ─── sticker without a club ("Club unknown") ─────────────────────────────────

const foundText = s => {
    const found = s.found ? new Date(s.found).toLocaleDateString('en-GB', { month: 'long', year: 'numeric' }) : '';
    const loc = (s.location || '').trim();
    return loc && found ? `Found in ${loc}, in ${found}` : loc ? `Found in ${loc}` : found ? `Found in ${found}` : '';
};

/**
 * ctx: { sticker, club: null, author: { id, display_name } | null, unknownStickers (approved, club_id NULL, any order) }
 * No old page to keep parity with. Robots follow the same blocklist rule as any sticker (a located sticker is never noindexed).
 * "Clubs named so far" and the author's "Confirm" come from js/v3-identify.js: guesses change between regenerations.
 */
function renderUnknownStickerV3(ctx) {
    const { sticker, author } = ctx;
    const city = cityName(sticker.location);
    const canonicalUrl = `${BASE_URL}/stickers/${sticker.id}.html`;
    const titleRaw = `Which club is this? Sticker #${sticker.id} | StickerHunt`;
    const descriptionRaw = `Unidentified football sticker #${sticker.id}${city ? ` found in ${city}` : ''}. Do you recognise the club? Name it on StickerHunt.`;
    const alt = `An unidentified football sticker${city ? ` found in ${city}` : ''}, #${sticker.id}`;
    const imageSchema = {
        "@context": "https://schema.org", "@type": "ImageObject",
        "name": `Unidentified sticker #${sticker.id}`, "description": descriptionRaw,
        "contentUrl": toLocalImgAbs(getDetailImageUrl(sticker.image_url)),
        "thumbnailUrl": toLocalImgAbs(getThumbnailUrl(sticker.image_url)),
        "width": 1200, "height": 1200, "encodingFormat": "image/webp", "url": canonicalUrl,
        "license": "https://stickerhunt.club/terms.html", "acquireLicensePage": "https://stickerhunt.club/about.html",
        "creator": { "@type": "Organization", "name": "StickerHunt", "url": "https://stickerhunt.club" },
        "copyrightHolder": { "@type": "Organization", "name": "StickerHunt" },
        "creditText": "StickerHunt", "copyrightNotice": "© 2026 StickerHunt", "caption": alt, "representativeOfPage": true
    };
    let line = escapeHtml(nfc(foundText(sticker)));
    if (author?.display_name) {
        const who = escapeHtml(nfc(author.display_name));
        const by = author.id ? `<a href="/u.html?id=${encodeURIComponent(author.id)}">${who}</a>` : who;
        line = line ? `${line}. Hunted by ${by}.` : `Hunted by ${by}.`;
    } else if (line) line += '.';
    const also = ctx.unknownStickers.filter(s => s.id !== sticker.id && s.image_url).sort((a, b) => a.id - b.id).slice(0, 12); // waiting longest first, like /identify/
    return replacePlaceholders(loadPage('sticker-unknown.html'), common({
        PAGE_TITLE: escapeHtml(titleRaw), META_DESCRIPTION: escapeHtml(descriptionRaw), CANONICAL_URL: canonicalUrl,
        NOINDEX_TAG: stickerNoindexTag(sticker), MULTILINGUAL_META: '',
        OG_IMAGE: cleanTrailingQuery(getOptimizedImageUrl(sticker.image_url)),
        IMAGE_SCHEMA: `<script type="application/ld+json">\n    ${jsonLdPayload(imageSchema, '    ')}\n    </script>`,
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: 'Help identify', url: '/identify/' }, { text: `Sticker #${sticker.id}`, url: `/stickers/${sticker.id}.html` }]),
        LCP_PRELOAD: `<link rel="preload" as="image" href="${toLocalImg(getDetailImageUrl(sticker.image_url))}" fetchpriority="high">`,
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, { text: 'Help identify', url: '/identify/' }, { text: `Sticker ${sticker.id}` }]),
        IMAGE_URL_LOCAL: toLocalImg(getDetailImageUrl(sticker.image_url)), IMAGE_ALT: escapeHtml(alt),
        STICKER_ID: sticker.id, AUTHOR_ID: escapeHtml(sticker.author_id || ''),
        FOUND_LINE: line ? `<p>${line}</p>` : '',
        ALSO_SECTION: also.length ? `<section aria-labelledby="s-more"><div class="head"><h2 id="s-more">Also unidentified</h2><a class="sm" href="/identify/">See all</a></div><ul class="grid">${also.map(s => stickerTile(s, null)).join('')}</ul></section>` : '',
    }));
}

// ─── feed with numbered pages (clubs, countries, cities) ─────────────────────
// Page 1: the add tile + 23 newest; page n ≥ 2: the next 24. URLs: <base>.html, <base>/<n>.html.
// Numbered pages are for search engines and no-JS readers. The feed script (not built yet) hides the pager
// and shows "More stickers load as you scroll" instead, so visitors see the mockup, not a pager.
function feed(stickers, page, base, { oldestFirst = false, firstUrl = null } = {}) {
    const newest = stickers.slice().sort((a, b) => oldestFirst ? a.id - b.id : b.id - a.id);
    const pages = clubPageCount(newest.length);
    const from = page === 1 ? 0 : PAGE_SIZE - 1 + (page - 2) * PAGE_SIZE;
    const shown = newest.slice(from, page === 1 ? PAGE_SIZE - 1 : from + PAGE_SIZE);
    const pageUrl = n => n === 1 && firstUrl ? firstUrl : `${base}${n === 1 ? '' : '/' + n}.html`;
    const pager = pages > 1
        ? `<nav class="pager" data-pager aria-label="Pages">${pagerNumbers(page, pages)
            .map(n => n === null ? '<span aria-hidden="true">…</span>' : n === page ? `<span aria-current="page">${n}</span>` : `<a href="${pageUrl(n)}">${n}</a>`).join('')}</nav>`
        : '';
    return { newest, pages, shown, pageUrl, pager };
}
const paged = (titleRaw, descriptionRaw, page, pages) => page === 1
    ? [titleRaw, descriptionRaw]
    : [titleRaw.replace(' | StickerHunt', `, Page ${page} of ${pages} | StickerHunt`), `${descriptionRaw} Page ${page} of ${pages}.`];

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
    const metaDescriptionRaw = `${clubNameClean} —${cityPartRaw} ${countryName}. ${stickerCount} football ${stickerWord} found on streets. Browse the collection at StickerHunt.`;
    const topStickers = selectTopRatedStickers(stickers, 3);
    const ogImage = topStickers.length > 0 ? cleanTrailingQuery(getOptimizedImageUrl(topStickers[0].image_url)) : 'https://stickerhunt.club/metash.png';
    const countryUrl = `/countries/${club.country.toUpperCase()}.html`;

    // ── body ──
    // Page 1: the add tile + 23 newest; page n ≥ 2: the next 24, no add tile, no Related (no duplicate blocks).
    const { pages, shown, pageUrl, pager } = feed(stickers, page, `/clubs/${club.id}`);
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
            line: `Club, ${plural(byClub.get(c.id).length, 'sticker')}`, stickers: byClub.get(c.id), icon: 'crest', iconUrl: c.icon_url
        })));

    return replacePlaceholders(loadPage('collection.html'), common({
        KIND: 'Club', FOLLOW_KEY: `club:${club.id}`, FOOT_SCRIPTS: '',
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
        NAME: escapeHtml(nfc(clubNameClean)), // no flag emoji in h1 (CLS, Iron Rule 4)
        COUNT_LINE: plural(stickerCount, 'sticker'),
        ABOUT: about ? `<div class="chead-body"><p class="about">${escapeHtml(nfc(about))}</p></div>` : '',
        EXTRA: related.length > 1
            ? `<section aria-labelledby="c-rel"><div class="head"><h2 id="c-rel">Related</h2><a href="/countries/${club.country.toUpperCase()}/clubs.html">See all</a></div><ul class="grid grid--c grid--row">${related.join('')}</ul></section>`
            : '',
        ADD_TILE: page === 1 ? addTile(`/add.html?club=${club.id}`) : '',
        STICKER_TILES: shown.map(s => stickerTile(s, club)).join(''),
        PAGER: pager,
    }));
}

/** Every page of a collection: [{ path, html }]. Writers also delete <base>/<n>.html above the last page. */
function allPages(render, ctx, count, base) {
    const pages = clubPageCount(count);
    return Array.from({ length: pages }, (_, i) => ({ path: i === 0 ? `${base}.html` : `${base}/${i + 1}.html`, html: render({ ...ctx, page: i + 1 }) }));
}

// ─── country page ────────────────────────────────────────────────────────────

/**
 * ctx: { code, clubs (all clubs of the country), stickers (country stickers: id, club_id, image_url, rating, games,
 *        location — in the order fetchAllPaginated returns them), stickerCountsByClub, page }
 * Head copied from regenerate-country-pages.js @ 90bc2512b (generateCountryPage L31-187).
 */
// Country intro from Wikipedia, credited with a link to the article (CC BY-SA). Only https Wikipedia links.
function countryAbout({ about, aboutSource }) {
    const text = trimToSentences((about || '').replace(/\s*\([^()]*\[[^\]]*\][^()]*\)/g, ''));
    if (!text) return '';
    const src = /^https:\/\/en\.wikipedia\.org\/wiki\//.test(aboutSource || '') ? ` <a href="${escapeHtml(aboutSource)}" rel="noopener">From Wikipedia</a>` : '';
    return `<div class="chead-body"><p class="about">${escapeHtml(nfc(text))}${src}</p></div>`;
}

export function renderCountryV3(ctx) {
    const { clubs, stickers, stickerCountsByClub } = ctx;
    const code = ctx.code.toUpperCase(), page = ctx.page || 1;
    // ── head: copied ──
    const countryName = getCountryName(code);
    const totalStickers = clubs.reduce((sum, club) => sum + (stickerCountsByClub[club.id] || 0), 0);
    const pageTitle = countryPageTitle(countryName, clubs.length);
    const metaDescription = `Browse ${totalStickers} football stickers from ${clubs.length} clubs in ${countryName}. Find stickers from ${countryName} clubs in the StickerHunt database.`;
    const clubsEnriched = clubs.map(club => {
        const count = stickerCountsByClub[club.id] || 0;
        let bestImg = null, bestRating = 0;
        stickers.filter(s => s.club_id === club.id).forEach(s => { if ((s.rating || 0) > bestRating) { bestRating = s.rating || 0; bestImg = s.image_url; } });
        return { ...club, stickerCount: count, bestImg, cleanName: stripEmoji(club.name) };
    }).sort((a, b) => a.cleanName.localeCompare(b.cleanName, 'en'));
    const topClubs = [...clubsEnriched].filter(c => c.stickerCount > 0 && c.bestImg).sort((a, b) => b.stickerCount - a.stickerCount).slice(0, 8);
    const ogImage = topClubs.length > 0 && topClubs[0].bestImg ? cleanTrailingQuery(getOptimizedImageUrl(topClubs[0].bestImg)) : 'https://stickerhunt.club/metash.png';
    const base = `/countries/${code}`;
    const { shown, pages, pageUrl, pager } = feed(stickers, page, base);
    const [titleRaw, descriptionRaw] = paged(pageTitle, metaDescription, page, pages);
    const canonicalUrl = BASE_URL + pageUrl(page);
    const schema = {
        "@context": "https://schema.org", "@type": "ItemList",
        "name": `Football clubs from ${countryName}`, "description": descriptionRaw,
        "url": canonicalUrl, "numberOfItems": clubs.length,
        "itemListElement": clubsEnriched.map((club, i) => ({ "@type": "ListItem", "position": i + 1, "name": club.cleanName, "url": `${BASE_URL}/clubs/${club.id}.html` }))
    };

    // ── body ──
    const clubsById = new Map(clubs.map(c => [c.id, c]));
    const byClub = new Map();
    for (const s of stickers.slice().sort((a, b) => b.id - a.id)) { if (!byClub.has(s.club_id)) byClub.set(s.club_id, []); byClub.get(s.club_id).push(s); }
    const related = clubsEnriched.filter(c => byClub.has(c.id))
        .sort((a, b) => byClub.get(b.id).length - byClub.get(a.id).length || a.id - b.id).slice(0, 6)
        .map(c => collectionCard({ url: `/clubs/${c.id}.html`, iconUrl: c.icon_url, title: flagSpan(c.country) + escapeHtml(nfc(c.cleanName)),
            line: `Club, ${plural(byClub.get(c.id).length, 'sticker')}`, stickers: byClub.get(c.id), icon: 'crest' }));

    return replacePlaceholders(loadPage('collection.html'), common({
        KIND: 'Country', FOLLOW_KEY: `country:${code}`, FOOT_SCRIPTS: '',
        PAGE_TITLE: titleRaw, META_DESCRIPTION: descriptionRaw, CANONICAL_URL: canonicalUrl, OG_IMAGE: ogImage,
        MULTILINGUAL_META: page === 1 ? generateMultilingualMeta({ type: 'country', countryCode: code, vars: { country: countryName, clubCount: clubs.length, total: totalStickers } }) : '',
        SCHEMA_JSON_LD: page === 1 ? `<script type="application/ld+json">\n    ${jsonLdPayload(schema, '    ')}\n    </script>` : '', // ItemList of all clubs only on page 1 (premortem 30.11)
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: countryName, url: `${base}.html` }, ...(page === 1 ? [] : [{ text: `Page ${page}`, url: pageUrl(page) }])]),
        LCP_PRELOAD: '',
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, ...(page === 1 ? [{ text: countryName }] : [{ text: countryName, url: pageUrl(1) }, { text: `Page ${page}` }])]),
        HEAD_ICON: `<span class="cover cover--icon" aria-hidden="true">${getCountryFlag(code)}</span>`,
        NAME: escapeHtml(countryName), COUNT_LINE: plural(totalStickers, 'sticker'), ABOUT: countryAbout(ctx),
        EXTRA: related.length ? `<section aria-labelledby="c-rel"><div class="head"><h2 id="c-rel">Related</h2><a href="${base}/clubs.html">See all</a></div><ul class="grid grid--c grid--row">${related.join('')}</ul></section>` : '',
        ADD_TILE: page === 1 ? addTile(`/add.html?country=${code}`) : '',
        STICKER_TILES: shown.map(s => stickerTile(s, clubsById.get(s.club_id))).join(''),
        PAGER: pager,
    }));
}
// ─── all clubs of a country (/countries/<CODE>/clubs.html) ──────────────────
// Keeps a crawlable link to every club of the country, which the old country page had and the v3 one does not.
// Biggest clubs first, then by name; clubs with no stickers stay (an automatic collection with 0 stickers remains).
export function renderCountryClubsV3({ code, clubs, stickers }) {
    code = code.toUpperCase();
    const countryName = getCountryName(code);
    const byClub = new Map(clubs.map(c => [c.id, []]));
    for (const s of stickers.slice().sort((a, b) => b.id - a.id)) byClub.get(s.club_id)?.push(s);
    const list = clubs.map(c => ({ ...c, clean: stripEmoji(c.name), n: byClub.get(c.id).length }))
        .sort((a, b) => b.n - a.n || a.clean.localeCompare(b.clean, 'en'));
    const url = `/countries/${code}/clubs.html`, canonicalUrl = BASE_URL + url;
    const titleRaw = `${countryName} Football Clubs — ${plural(list.length, 'Club')} | StickerHunt`;
    const descriptionRaw = `All ${list.length} football clubs from ${countryName} with stickers found on the street, from the most collected to the rarest. Browse them at StickerHunt.`;
    const top = list.find(c => c.n);
    const schema = {
        "@context": "https://schema.org", "@type": "ItemList", "name": `Football clubs from ${countryName}`, "url": canonicalUrl, "numberOfItems": list.length,
        "itemListElement": list.map((c, i) => ({ "@type": "ListItem", "position": i + 1, "name": c.clean, "url": `${BASE_URL}/clubs/${c.id}.html` }))
    };
    return replacePlaceholders(loadPage('list.html'), common({
        FOOT_SCRIPTS: '', PAGE_TITLE: escapeHtml(titleRaw), META_DESCRIPTION: escapeHtml(descriptionRaw), CANONICAL_URL: canonicalUrl,
        OG_IMAGE: top ? cleanTrailingQuery(getOptimizedImageUrl(byClub.get(top.id)[0].image_url)) : 'https://stickerhunt.club/metash.png',
        MULTILINGUAL_META: '', LCP_PRELOAD: '',
        SCHEMA_JSON_LD: `<script type="application/ld+json">\n    ${jsonLdPayload(schema, '    ')}\n    </script>`,
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: countryName, url: `/countries/${code}.html` }, { text: 'Clubs', url }]),
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, { text: countryName, url: `/countries/${code}.html` }, { text: 'Clubs' }]),
        NAME: `Clubs in ${escapeHtml(countryName)}`, COUNT_LINE: plural(list.length, 'club'),
        CARDS: list.map(c => collectionCard({ url: `/clubs/${c.id}.html`, iconUrl: c.icon_url, title: flagSpan(c.country) + escapeHtml(nfc(c.clean)),
            line: `Club, ${plural(c.n, 'sticker')}`, stickers: byClub.get(c.id), icon: 'crest' })).join(''),
    }));
}
export const renderCountryPagesV3 = ctx => allPages(renderCountryV3, ctx, ctx.stickers.length, `countries/${ctx.code.toUpperCase()}`);

// ─── city page ───────────────────────────────────────────────────────────────

/**
 * ctx: { name, slug, stickers (location starts with the city: id, club_id, image_url, location, latitude, longitude, found),
 *        clubsMap (every club, in fetch order), wiki (city-wiki-cache entry), page }
 * Head copied from generate-city-pages.js @ 90bc2512b (main L524-593), including its quirk of taking the multilingual
 * country from the first club in clubsMap (marked there as such; fix it in both places or neither, parity checks it).
 */
export function renderCityV3(ctx) {
    const { name: cityName, slug, stickers, clubsMap, wiki } = ctx;
    const page = ctx.page || 1;
    // ── head: copied ──
    const stickerCount = stickers.length;
    const clubs = [...new Set(stickers.map(s => s.club_id))].map(id => clubsMap[id]).filter(Boolean);
    const locationCountries = stickers.map(s => s.location?.split(',')[1]?.trim()).filter(Boolean);
    const resolvedCountry = (locationCountries.length > 0 ? locationCountries[0] : null) || wiki?.country;
    const stickerWord = stickerCount !== 1 ? 'Stickers' : 'Sticker';
    const pageTitle = `${cityName} Football Stickers — ${stickerCount} ${stickerWord} Found | StickerHunt`;
    const metaDescription = `${stickerCount} football stickers from ${clubs.length} clubs found on streets of ${cityName}${resolvedCountry ? `, ${resolvedCountry}` : ''}. Browse the collection and see where they were found.`;
    const top = selectTopRatedStickers(stickers, 1);
    const ogImage = top.length > 0 ? getOptimizedImageUrl(top[0].image_url) : 'https://stickerhunt.club/metash.png';
    const firstClub = Object.values(clubsMap)[0];
    const base = `/cities/${slug}`;
    const { shown, pages, pageUrl, pager } = feed(stickers, page, base);
    const [titleRaw, descriptionRaw] = paged(pageTitle, metaDescription, page, pages);
    const canonicalUrl = BASE_URL + pageUrl(page);
    const withCoords = stickers.filter(s => s.latitude != null && s.longitude != null).length;

    // ── body ──
    // cities.description (owner edits it on the page, 01.12) wins over the Wikipedia intro, as for clubs
    const about = trimToSentences((ctx.description || wiki?.intro || '').replace(/\s*\([^()]*\[[^\]]*\][^()]*\)/g, ''));
    const map = withCoords
        ? `<section class="mapblock" aria-label="Map"><div class="map" id="map" data-city="${escapeHtml(slug)}" role="img" aria-label="Map of ${escapeHtml(cityName)} with the places where stickers were found"><p class="map-off">Map unavailable</p></div></section>`
        : '';

    return replacePlaceholders(loadPage('collection.html'), common({
        KIND: 'City', FOLLOW_KEY: `city:${slug}`,
        FOOT_SCRIPTS: withCoords
            ? '<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" integrity="sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=" crossorigin="">\n<script defer src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js" integrity="sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=" crossorigin=""></script>\n<script defer src="/js/v3-city-map.js"></script>'
            : '',
        PAGE_TITLE: titleRaw, META_DESCRIPTION: descriptionRaw, CANONICAL_URL: canonicalUrl, OG_IMAGE: cleanTrailingQuery(ogImage),
        MULTILINGUAL_META: page === 1 ? generateMultilingualMeta({ type: 'city', countryCode: firstClub?.country || null, vars: { city: cityName, count: stickerCount } }) : '',
        // Old city-page.html interpolated these into raw JSON (a quote in a name broke it); same fields, built safely.
        SCHEMA_JSON_LD: `<script type="application/ld+json">\n    ${jsonLdPayload({ "@context": "https://schema.org", "@type": "CollectionPage", "name": titleRaw, "description": descriptionRaw, "url": canonicalUrl,
            "about": { "@type": "Place", "name": cityName }, "isPartOf": { "@type": "WebSite", "name": "StickerHunt", "url": "https://stickerhunt.club" } }, '    ')}\n    </script>`,
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: 'Collections', url: '/collections/' }, { text: cityName, url: `${base}.html` }, ...(page === 1 ? [] : [{ text: `Page ${page}`, url: pageUrl(page) }])]),
        LCP_PRELOAD: '',
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, { text: 'Collections', url: '/collections/' }, ...(page === 1 ? [{ text: cityName }] : [{ text: cityName, url: pageUrl(1) }, { text: `Page ${page}` }])]),
        HEAD_ICON: /^https:\/\/rbmeslzlbsolkxnvesqb\.supabase\.co\/storage\/v1\/object\/public\/stickers\/icons\//.test(ctx.iconUrl || '')
            ? `<span class="cover cover--icon"><img src="${escapeHtml(ctx.iconUrl)}" alt=""></span>`
            : `<span class="cover cover--icon" aria-hidden="true">${ICON.pin}</span>`,
        NAME: escapeHtml(nfc(cityName)), COUNT_LINE: plural(stickerCount, 'sticker'),
        ABOUT: about ? `<div class="chead-body"><p class="about">${escapeHtml(nfc(about))}</p></div>` : '',
        EXTRA: map,
        ADD_TILE: page === 1 ? addTile(`/add.html?city=${encodeURIComponent(slug)}`) : '',
        STICKER_TILES: shown.map(s => stickerTile(s, clubsMap[s.club_id])).join(''),
        PAGER: pager,
    }));
}
export const renderCityPagesV3 = ctx => allPages(renderCityV3, ctx, ctx.stickers.length, `cities/${ctx.slug}`);

// ─── Help identify list (/identify/) ──────────────────────────────────────────

/**
 * ctx: { stickers (approved, club_id NULL: id, image_url, location), page }
 * Waiting longest first. With no stickers the page stays: the header and one "Add a sticker" tile (SPEC §5, empty auto-collection).
 */
export function renderIdentifyV3(ctx) {
    const { stickers } = ctx, page = ctx.page || 1;
    const { shown, pages, pageUrl, pager } = feed(stickers, page, '/identify', { oldestFirst: true, firstUrl: '/identify/' });
    const [titleRaw, descriptionRaw] = paged('Help identify football stickers | StickerHunt',
        'Football stickers found on the street whose club nobody has named yet. Recognise a crest, a slogan or a date? Name the club.', page, pages);
    const canonicalUrl = BASE_URL + pageUrl(page);
    const top = stickers.find(s => s.image_url);
    return replacePlaceholders(loadPage('collection.html'), common({
        KIND: 'Collection', FOLLOW_KEY: 'collection:identify', FOOT_SCRIPTS: '',
        NOINDEX_TAG: stickers.length ? '' : '<meta name="robots" content="noindex, follow">', // empty list: keep the page, keep it out of the index
        PAGE_TITLE: escapeHtml(titleRaw), META_DESCRIPTION: escapeHtml(descriptionRaw), CANONICAL_URL: canonicalUrl,
        OG_IMAGE: top ? cleanTrailingQuery(getOptimizedImageUrl(top.image_url)) : 'https://stickerhunt.club/metash.png',
        MULTILINGUAL_META: '',
        SCHEMA_JSON_LD: `<script type="application/ld+json">\n    ${jsonLdPayload({ "@context": "https://schema.org", "@type": "CollectionPage", "name": titleRaw, "description": descriptionRaw, "url": canonicalUrl,
            "isPartOf": { "@type": "WebSite", "name": "StickerHunt", "url": "https://stickerhunt.club" } }, '    ')}\n    </script>`,
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: 'Help identify', url: '/identify/' }, ...(page === 1 ? [] : [{ text: `Page ${page}`, url: pageUrl(page) }])]),
        LCP_PRELOAD: '',
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, ...(page === 1 ? [{ text: 'Help identify' }] : [{ text: 'Help identify', url: '/identify/' }, { text: `Page ${page}` }])]),
        HEAD_ICON: '<span class="cover cover--icon"><img src="/identify-icon.png?v=2" alt=""></span>', // question-mark icon (Victor 13.12)
        NAME: 'Help identify', COUNT_LINE: plural(stickers.length, 'sticker'),
        ABOUT: '<div class="chead-body"><p class="about">Stickers whose club nobody has named yet. Open one and name the club if you recognise a crest, a slogan or a date. A sticker leaves this collection when its club is confirmed and checked.</p></div>',
        EXTRA: '',
        ADD_TILE: page === 1 ? addTile('/add.html?club=unknown') : '',
        STICKER_TILES: shown.map(s => stickerTile(s, null)).join(''),
        PAGER: pager,
    }));
}
// /identify/ is a folder: page 1 → identify/index.html, page n → identify/<n>.html
export const renderIdentifyPagesV3 = ctx => allPages(renderIdentifyV3, ctx, ctx.stickers.length, 'identify')
    .map((p, i) => i === 0 ? { ...p, path: 'identify/index.html' } : p);

// ─── quizzes (/quizzes/) — DEFERRED (Victor 30.11): not generated, not linked; quiz.html stays as is ─

/**
 * ctx: { stickers: [a, b] (approved, with a photo: the two card pictures) }
 * The quizzes themselves stay in quiz.html (SPEC §2); cards start a mode via quiz.html?play=…
 * Modes are the ones quiz.html has today: Easy (no account), Medium and Hard (account), Time To Run, Hunt them all.
 */
export function renderQuizzesV3({ stickers }) {
    const card = (s, title, text, links) => `<div class="card">${s?.image_url ? `<img src="${getThumbnailUrl(s.image_url)}" alt="" width="300" height="300" loading="lazy" decoding="async">` : '<span class="cover" aria-hidden="true"></span>'}<h2>${title}</h2><p class="muted sm">${text}</p><div class="opts">${links.map(([href, label]) => `<a class="btn" href="${href}">${label}</a>`).join('')}</div></div>`;
    const titleRaw = 'Football sticker quizzes | StickerHunt';
    const descriptionRaw = 'Guess the football club from a sticker found on the street: classic quiz at three levels, or two quizzes against the clock.';
    return replacePlaceholders(loadPage('quizzes.html'), common({
        PAGE_TITLE: escapeHtml(titleRaw), META_DESCRIPTION: escapeHtml(descriptionRaw), CANONICAL_URL: `${BASE_URL}/quizzes/`,
        OG_IMAGE: stickers[0]?.image_url ? cleanTrailingQuery(getOptimizedImageUrl(stickers[0].image_url)) : 'https://stickerhunt.club/metash.png',
        MULTILINGUAL_META: '', LCP_PRELOAD: '',
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: 'Quizzes', url: '/quizzes/' }]),
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, { text: 'Quizzes' }]),
        CARDS: card(stickers[0], 'Classic quiz', 'One sticker, four clubs, ten seconds. Three lives. Easy needs no account; Medium and Hard need one.',
                [['/quiz.html?play=easy', 'Easy'], ['/quiz.html?play=medium', 'Medium'], ['/quiz.html?play=hard', 'Hard']])
             + card(stickers[1], 'Against the clock', 'Time To Run: as many as you can in 60 seconds. Hunt them all: 18 stickers in 45 seconds.',
                [['/quiz.html?play=ttr', 'Time To Run'], ['/quiz.html?play=hunt', 'Hunt them all']]),
    }));
}

// ─── blog (/blog/, /blog/<slug>.html) ────────────────────────────────────────

/** "---\nkey: value\n---\nbody" → { meta, body }. Values are plain strings; no YAML beyond that. */
export function parsePost(src) {
    const m = /^---\n([\s\S]*?)\n---\n?([\s\S]*)$/.exec(src.replace(/\r\n/g, '\n'));
    if (!m) throw new Error('post has no front matter');
    const meta = Object.fromEntries(m[1].split('\n').filter(l => l.includes(':')).map(l => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
    for (const k of ['title', 'lead', 'date']) if (!meta[k]) throw new Error(`post front matter misses "${k}"`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(meta.date)) throw new Error(`post date must be YYYY-MM-DD, got "${meta.date}"`);
    if (meta.time && !/^\d{2}:\d{2}$/.test(meta.time)) throw new Error(`post time must be HH:MM, got "${meta.time}"`);
    return { meta, body: m[2] };
}

/** A post with a future date + time (Europe/Madrid, like the announcement slots) waits: no page, no tile, no sitemap entry. */
export const isDue = (meta, now = new Date()) =>
    `${meta.date} ${meta.time || '00:00'}` <= now.toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 16);

// ponytail: a small Markdown subset (## headings, paragraphs, [links](/x), **bold**, *italic*,
// "::: stickers 1 2 3 | caption" strips and "::: photo /blog/img/x.webp | caption" pictures). Posts are written by us; a full parser lands when a post needs more.
const inline = t => escapeHtml(t)
    .replace(/\[([^\]]+)\]\(((?:\/|https:\/\/)[^)\s"]*)\)/g, '<a href="$2">$1</a>')
    .replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>')
    .replace(/\*([^*]+)\*/g, '<i>$1</i>');
export const PHOTO_SRC = /^\/blog\/img\/[a-z0-9-]+\.(?:webp|jpg|png)$/;
// photos: Map src → { width, height } (generate-blog.js reads them from the files, so the page does not jump)
export function mdToHtml(md, stickersById, clubsById, photos = new Map()) {
    return md.trim().split(/\n{2,}/).map(block => {
        const b = block.trim();
        if (b.startsWith('## ')) return `<h2>${inline(b.slice(3))}</h2>`;
        const ph = /^::: photo (\S+)\s*\|\s*(.+)$/.exec(b);
        if (ph) { // a photo that is not a sticker (a match, a mural): its own shape, a caption with the source is required
            const [, src, cap] = ph, size = photos.get(src);
            if (!PHOTO_SRC.test(src) || !size) throw new Error(`photo ${src}: must be /blog/img/<name>.webp|jpg|png and exist`);
            const alt = cap.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*/g, '');
            return `<figure><img src="${src}" alt="${escapeHtml(alt)}" width="${size.width}" height="${size.height}" loading="lazy" decoding="async"><figcaption>${inline(cap)}</figcaption></figure>`;
        }
        if (b.startsWith('::: ') && !/^::: stickers /.test(b)) throw new Error(`unknown or broken block: ${b.slice(0, 60)}`); // a wrapped caption must not leak as text
        const st = /^::: stickers ([\d ,]+)(?:\|(.*))?$/.exec(b);
        if (st) {
            const tiles = st[1].split(/[ ,]+/).filter(Boolean).map(Number).map(id => {
                const s = stickersById.get(id);
                if (!s) throw new Error(`post references sticker ${id}, not found or not approved`);
                return stickerTile(s, clubsById.get(s.club_id) || null);
            });
            return `<figure><ul class="grid grid--3">${tiles.join('')}</ul>${st[2]?.trim() ? `<figcaption>${inline(st[2].trim())}</figcaption>` : ''}</figure>`;
        }
        return `<p>${inline(b.replace(/\s*\n\s*/g, ' '))}</p>`;
    }).join('\n');
}

const postDate = iso => new Date(iso + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
// same-day posts are ordered by the optional `time: HH:MM` front-matter field
const newestFirst = (a, b) => (b.meta.date + (b.meta.time || '')).localeCompare(a.meta.date + (a.meta.time || ''));
const postCard = p => `<li><a class="pcard" href="/blog/${p.slug}.html"><img src="${getThumbnailUrl(p.cover.image_url)}" alt="" width="300" height="300" loading="lazy" decoding="async"><h3><span>${escapeHtml(nfc(p.meta.title))}</span></h3><span class="t2">${postDate(p.meta.date)}</span></a></li>`;

/**
 * "In this post" (Victor 16.12.2026): the cover sticker and the collections it belongs to, as on the sticker page.
 * ctx: { sticker (id, image_url, location, found), club | null, cityPage | null, clubCount, cityCount, countryCount,
 *        author: { id, display_name, count } | null }
 */
function inPostRows(ctx) {
    const { sticker: s, club } = ctx;
    const found = nfc(foundText(s));
    const rows = [`<li><a class="prow" href="/stickers/${s.id}.html"><img src="${getThumbnailUrl(s.image_url)}" alt="" width="48" height="48" loading="lazy" decoding="async"><span><b>Sticker #${s.id}</b>${found ? `<small>${escapeHtml(found)}</small>` : ''}</span></a></li>`];
    const city = cityName(s.location);
    if (club) {
        const name = nfc(stripEmoji(club.name));
        rows.push(listRow({ url: `/clubs/${club.id}.html`, ico: club.icon_url ? `<img class="crest" src="${escapeHtml(club.icon_url)}" alt="">` : `<span class="ico">${ICON.crest}</span>`,
            name: flagSpan(club.country) + escapeHtml(name), label: name, line: `Club, ${plural(ctx.clubCount, 'sticker')}`, followKey: `club:${club.id}` }));
    }
    if (city && ctx.cityPage) rows.push(listRow({ url: `/cities/${ctx.cityPage}.html`, ico: `<span class="ico">${ICON.pin}</span>`, name: escapeHtml(nfc(city)), label: nfc(city),
        line: `City, ${plural(ctx.cityCount, 'sticker')}`, followKey: `city:${ctx.cityPage}` }));
    if (club) {
        const country = getCountryName(club.country);
        rows.push(listRow({ url: `/countries/${club.country.toUpperCase()}.html`, ico: `<span class="ico" aria-hidden="true">${getCountryFlag(club.country)}</span>`, name: escapeHtml(country), label: country,
            line: `Country, ${plural(ctx.countryCount, 'sticker')}`, followKey: `country:${club.country.toUpperCase()}` }));
    }
    const a = ctx.author;
    if (a?.display_name) { // people have no Follow in this release: plain row
        const who = nfc(a.display_name), ini = who.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
        rows.push(`<li><a class="prow" href="/u.html?id=${encodeURIComponent(a.id)}">${/^https:\/\/(rbmeslzlbsolkxnvesqb\.supabase\.co|lh3\.googleusercontent\.com)\//.test(a.avatar_url || '') ? `<img class="ini" src="${escapeHtml(a.avatar_url)}" alt="" width="48" height="48" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : `<span class="ico" aria-hidden="true">${escapeHtml(ini)}</span>`}<span><b>${escapeHtml(who)}</b><small>Member, ${plural(a.count, 'sticker')}</small></span></a></li>`);
    }
    return `<section aria-labelledby="p-in" class="article"><div class="head"><h2 id="p-in">In this post</h2></div><ul class="part">${rows.join('')}</ul></section>`;
}

/**
 * posts: [{ slug, meta, body, cover (sticker or null) }] — published only, any order.
 * ctx for one post: { post, posts, stickersById, clubsById, inPost (see inPostRows) | null }
 */
export function renderBlogPostV3({ post, posts, stickersById, clubsById, inPost = null, photos }) {
    const { meta, slug } = post;
    const canonicalUrl = `${BASE_URL}/blog/${slug}.html`;
    const html = mdToHtml(post.body, stickersById, clubsById, photos);
    const words = post.body.split(/\s+/).filter(w => /\w/.test(w)).length;
    const minutes = Math.max(1, Math.round(words / 200));
    const author = meta.author || 'StickerHunt';
    const img = post.cover ? cleanTrailingQuery(getOptimizedImageUrl(post.cover.image_url)) : 'https://stickerhunt.club/metash.png';
    const next = posts.filter(p => p.slug !== slug).sort((a, b) => newestFirst(a, b)).slice(0, 3);
    const schema = { "@context": "https://schema.org", "@type": "BlogPosting", "headline": meta.title, "description": meta.description || meta.lead,
        "datePublished": meta.date, "dateModified": meta.updated || meta.date, "image": img, "url": canonicalUrl, "mainEntityOfPage": canonicalUrl,
        "author": meta.author ? { "@type": "Person", "name": meta.author } : { "@type": "Organization", "name": "StickerHunt", "url": BASE_URL },
        "publisher": { "@type": "Organization", "name": "StickerHunt", "url": BASE_URL } };
    return replacePlaceholders(loadPage('blog-post.html'), common({
        PAGE_TITLE: escapeHtml(`${meta.title} | StickerHunt`), META_DESCRIPTION: escapeHtml(meta.description || meta.lead), CANONICAL_URL: canonicalUrl,
        OG_IMAGE: img, MULTILINGUAL_META: '',
        LCP_PRELOAD: post.cover ? `<link rel="preload" as="image" href="${toLocalImg(getDetailImageUrl(post.cover.image_url))}" fetchpriority="high">` : '',
        SCHEMA_JSON_LD: `<script type="application/ld+json">\n    ${jsonLdPayload(schema, '    ')}\n    </script>`,
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: 'Blog', url: '/blog/' }, { text: meta.title, url: `/blog/${slug}.html` }]),
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, { text: 'Blog', url: '/blog/' }, { text: meta.title }]),
        TITLE: escapeHtml(nfc(meta.title)), LEAD: inline(nfc(meta.lead)),
        BYLINE: `By ${escapeHtml(nfc(author))}, <time datetime="${meta.date}">${postDate(meta.date)}</time>, ${minutes} minute${minutes === 1 ? '' : 's'} to read`,
        COVER: post.cover ? `<img class="article-img" src="${toLocalImg(getDetailImageUrl(post.cover.image_url))}" alt="${escapeHtml(nfc(meta.cover_alt || meta.title))}" width="1200" height="1200" fetchpriority="high">` : '',
        BODY: html,
        IN_POST: inPost ? inPostRows(inPost) : '',
        NEXT: next.length ? `<section aria-labelledby="p-next"><div class="head"><h2 id="p-next">Read next</h2><a href="/blog/">See all</a></div><ul class="posts">${next.map(postCard).join('')}</ul></section>` : '',
    }));
}

export function renderBlogListV3({ posts }) {
    const sorted = posts.slice().sort((a, b) => newestFirst(a, b));
    const titleRaw = 'Blog | StickerHunt';
    const descriptionRaw = 'Stories behind football stickers found on the street: cities, clubs, away days and the people who make them.';
    return replacePlaceholders(loadPage('blog-list.html'), common({
        PAGE_TITLE: escapeHtml(titleRaw), META_DESCRIPTION: escapeHtml(descriptionRaw), CANONICAL_URL: `${BASE_URL}/blog/`,
        OG_IMAGE: sorted[0]?.cover ? cleanTrailingQuery(getOptimizedImageUrl(sorted[0].cover.image_url)) : 'https://stickerhunt.club/metash.png',
        MULTILINGUAL_META: '', LCP_PRELOAD: '',
        // An empty blog is not shown in navigation (SPEC: Blog appears when it has posts) and stays out of the index.
        NOINDEX_TAG: sorted.length ? '' : '<meta name="robots" content="noindex, follow">',
        BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: 'Blog', url: '/blog/' }]),
        CRUMBS: crumbs([{ text: 'Home', url: '/' }, { text: 'Blog' }]),
        POSTS: sorted.length ? `<ul class="posts">${sorted.map(postCard).join('')}</ul>` : '<p class="muted">No posts yet.</p>',
    }));
}

// ─── home ────────────────────────────────────────────────────────────────────

/**
 * ctx: { stickers (approved; id, club_id, image_url, location, latitude, longitude, clubs: { name, country }),
 *        clubs (all clubs), cityPages (Set of slugs that have /cities/<slug>.html) }
 * Head = templates/index-page.html + generateIndexPage counts (generate-static-pages.js L1099-1200) @ 90bc2512b, minus
 * FAQPage (v3 home has no questions block; Google wants schema to match visible content) and with the SearchAction
 * moved from catalogue.html?search= (becomes a redirect) to /search.html?q=.
 */
export function renderHomeV3({ stickers, clubs, cityPages, cityIcons = new Map(), posts = [] }) {
    const countries = new Set(stickers.map(s => s.clubs?.country?.toUpperCase()).filter(Boolean));
    const clubsWithStickers = new Set(stickers.map(s => s.club_id)).size;
    const newest = stickers.slice().sort((a, b) => b.id - a.id);
    const clubOf = s => s.clubs ? { ...s.clubs, id: s.club_id } : null;

    // Rotation: a new random five per visit (js/v3-home.js) out of the 40 newest; the first five are the no-JS frame.
    const rot = newest.filter(s => s.image_url).slice(0, 40).map(s => ({
        id: s.id, img: toLocalImg(getDetailImageUrl(s.image_url)), club: s.clubs ? nfc(stripEmoji(s.clubs.name)) : 'Club unknown',
        flag: s.clubs ? getCountryFlag(s.clubs.country) : '', city: nfc(cityName(s.location)) }));
    const first = rot[0];
    const rotFirst = first
        ? `<img class="on" src="${first.img}" alt="" width="1200" height="1200" fetchpriority="high"><a class="rot-cap" href="/stickers/${first.id}.html"><b><span class="flag" aria-hidden="true">${first.flag}</span>${escapeHtml(first.club)}</b>${first.city ? `<span class="sm">Found in ${escapeHtml(first.city)}</span>` : ''}</a>`
        : '';

    // Cities: centroid of every city that has a page; the 24 biggest are links when there is no map.
    const groups = new Map();
    for (const s of stickers) {
        const name = cityName(s.location); if (!name) continue;
        const slug = cityToSlug(name); if (!cityPages.has(slug)) continue;
        const g = groups.get(slug) || { n: nfc(name), s: slug, c: 0, la: 0, lo: 0, k: 0, img: null };
        g.c++; if (s.latitude != null && s.longitude != null) { g.la += s.latitude; g.lo += s.longitude; g.k++; }
        if (!g.img && s.image_url) g.img = getThumbnailUrl(s.image_url);
        groups.set(slug, g);
    }
    const cities = [...groups.values()].sort((a, b) => b.c - a.c);
    const points = cities.filter(g => g.k).map(g => ({ n: g.n, s: g.s, c: g.c, la: +(g.la / g.k).toFixed(4), lo: +(g.lo / g.k).toFixed(4), img: g.img,
        ...(OWN_ICON_ANY.test(cityIcons.get(g.s) || '') ? { i: cityIcons.get(g.s) } : {}) })); // coat of arms for the map card (Victor 01.12)
    const citiesBlock = cities.length ? `<section aria-labelledby="h-map"><div class="head"><h2 id="h-map">Cities</h2><a href="/collections/">See all</a></div>
<div class="mapblock mapblock--find"><div class="map" id="map" data-cities="${escapeHtml(JSON.stringify(points))}" role="img" aria-label="Map with the cities where stickers were found"><ul class="map-list">${cities.slice(0, 24).map(g => `<li><a href="/cities/${g.s}.html">${escapeHtml(g.n)}</a></li>`).join('')}</ul></div>
<form class="mapfind" role="search" action="/search.html"><label class="visually-hidden" for="ms">Find a city</label><input id="ms" name="q" type="search" placeholder="Find a city" autocomplete="off" list="ms-cities"><datalist id="ms-cities">${cities.map(g => `<option value="${escapeHtml(g.n)}">`).join('')}</datalist><button class="btn" type="submit">Show</button></form></div></section>` : '';

    // Clubs: the six biggest clubs, as in the mockup (newest would turn the row into one upload batch).
    const byClub = new Map();
    for (const s of newest) { if (!byClub.has(s.club_id)) byClub.set(s.club_id, []); byClub.get(s.club_id).push(s); }
    const counts = new Map(); stickers.forEach(s => counts.set(s.club_id, (counts.get(s.club_id) || 0) + 1));
    const clubCards = [...byClub.keys()].sort((x, y) => counts.get(y) - counts.get(x) || x - y).slice(0, 6).map(id => { const c = clubOf(byClub.get(id)[0]);
        return collectionCard({ url: `/clubs/${id}.html`, iconUrl: c.icon_url, title: flagSpan(c.country) + escapeHtml(nfc(stripEmoji(c.name))), line: `Club, ${plural(counts.get(id), 'sticker')}`, stickers: byClub.get(id), icon: 'crest' }); });

    // Help identify (Victor 14.12.2026): one sticker without a club, a new random one per visit (js/v3-home.js picks
    // from the 24 newest); the first one is the no-JS frame. The button opens the sticker page, where the guess form is.
    // No sticker without a club: the block is not there (DESIGN 7b, an empty block goes away).
    const idf = newest.filter(s => !s.club_id && s.image_url).slice(0, 24).map(s => ({
        id: s.id, img: toLocalImg(getDetailImageUrl(s.image_url)), city: nfc(cityName(s.location)), t: nfc(foundText(s)) }));
    const idfLead = x => `${x.t ? `${escapeHtml(x.t)}. ` : ''}Name the club if you know it.`;
    const i0 = idf[0];
    const identifyBlock = i0 ? `<section aria-labelledby="h-idf" data-idf="${escapeHtml(JSON.stringify(idf))}"><div class="head"><h2 id="h-idf">Help identify</h2><a href="/identify/">See all</a></div>
<div class="idf-h"><a class="tile idf-h-big" href="/stickers/${i0.id}.html"><img src="${i0.img}" alt="Sticker #${i0.id}, club unknown${i0.city ? `, ${escapeHtml(i0.city)}` : ''}" width="600" height="600" loading="lazy" decoding="async"><span class="t1">Club unknown</span><span class="t2">${escapeHtml(i0.city)}</span></a>
<div class="idf-h-txt"><div><p class="idf-h-q">Which club is this?</p><p class="lead">${idfLead(i0)}</p></div><div><a class="btn btn--wide" href="/stickers/${i0.id}.html">I know this one</a></div></div></div></section>` : '';

    // Blog (Victor 16.12.2026, variant A): the three newest posts, between Help identify and Newest. No posts, no block.
    const latest = posts.filter(p => p.cover?.image_url).sort((a, b) => newestFirst(a, b)).slice(0, 3);
    const blogBlock = latest.length ? `<section aria-labelledby="h-blog"><div class="head"><h2 id="h-blog">Blog</h2><a href="/blog/">See all</a></div><ul class="posts">${latest.map(postCard).join('')}</ul></section>` : '';

    const website = {
        "@context": "https://schema.org", "@type": "WebSite", "name": "StickerHunt", "alternateName": "Football Sticker Database",
        "description": "The world's football sticker database. Identify football clubs from fan-spotted stickers, explore sticker culture by city and country.",
        "url": "https://stickerhunt.club/",
        "potentialAction": { "@type": "SearchAction", "target": "https://stickerhunt.club/search.html?q={search_term_string}", "query-input": "required name=search_term_string" }
    };
    return replacePlaceholders(loadPage('home.html'), {
        CSS_VERSION,
        TOTAL_STICKERS: stickers.length.toLocaleString('en-US'), TOTAL_CLUBS: clubs.length.toLocaleString('en-US'), TOTAL_COUNTRIES: countries.size,
        WEBSITE_SCHEMA: `<script type="application/ld+json">\n    ${jsonLdPayload(website, '    ')}\n    </script>`,
        LCP_PRELOAD: first ? `<link rel="preload" as="image" href="${first.img}" fetchpriority="high">` : '',
        HERO_LINE: `${stickers.length.toLocaleString('en-GB')} fan stickers from ${clubsWithStickers.toLocaleString('en-GB')} clubs in ${countries.size} countries, photographed where they were stuck.`,
        ROT_JSON: escapeHtml(JSON.stringify(rot)), ROT_FIRST: rotFirst,
        CITIES: citiesBlock,
        CLUBS: clubCards.length ? `<section aria-labelledby="h-clubs"><div class="head"><h2 id="h-clubs">Clubs</h2><a href="/collections/">See all</a></div><ul class="grid grid--c grid--row">${clubCards.join('')}</ul></section>` : '',
        IDENTIFY: identifyBlock,
        BLOG: blogBlock,
        FRESH_TILES: newest.slice(0, PAGE_SIZE).map(s => stickerTile(s, clubOf(s))).join(''),
    });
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

/**
 * Pages drawn in the browser (SPEC §2: noindex, no data in HTML). The shell is the same top bar, footer and CSS;
 * the page's own script does the rest. Written by build.js buildAppPages(), not by any per-row workflow.
 */
const PEOPLE_BODY = `<div class="task"><p class="muted" id="pp-wait">Loading…</p><noscript><p>This page needs JavaScript.</p></noscript></div>`;
const APP_PAGES = {
    'add.html': {
        title: 'Add a sticker | StickerHunt',
        body: `<section class="task" id="add" hidden><h1>Add a sticker</h1><p class="intro">One sticker per photo. We read the place and the date from the photo; you can correct them.</p></section>
<div class="task"><p class="muted" id="add-wait">Loading…</p><noscript><p>Adding a sticker needs JavaScript.</p></noscript></div>`,
        scripts: '<script defer src="/js/v3-add.js"></script>',
    },
    // Profiles and collections of people (SPEC §2: noindex, drawn in the browser). One script, three pages.
    'me.html': { title: 'My StickerHunt | StickerHunt', body: PEOPLE_BODY, scripts: '<script defer src="/js/v3-people.js"></script>' },
    'u.html': { title: 'Member | StickerHunt', body: PEOPLE_BODY, scripts: '<script defer src="/js/v3-people.js"></script>' },
    'c.html': { title: 'Collection | StickerHunt', body: PEOPLE_BODY, scripts: '<script defer src="/js/v3-people.js"></script>' },
    // Owner only (SPEC §2): review queue; anyone else sees "This page is not here". js/v3-admin.js
    'admin.html': {
        title: 'Review queue | StickerHunt',
        body: `<div class="task"><p class="muted" id="ad-wait">Loading…</p><noscript><p>This page needs JavaScript.</p></noscript></div>`,
        scripts: '<script defer src="/js/v3-admin.js"></script>',
    },
    // Search results (SPEC §5): drawn from /search-index.json + public collections; js/v3-search.js
    'search.html': {
        title: 'Search | StickerHunt',
        body: `<nav class="crumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><span aria-current="page">Search</span></nav>
<section id="sr"><p class="kind">Search</p><h1 id="sr-h">Search</h1><form class="find find--page" role="search" action="/search.html"><label class="visually-hidden" for="sq">Find a club, city or country</label><input id="sq" name="q" type="search" placeholder="Find a club, city or country" autocomplete="off"><button class="btn btn--strong" type="submit">Search</button></form><noscript><p>Search needs JavaScript. <a href="/collections/">See all collections</a></p></noscript></section>`,
        scripts: '<script defer src="/js/v3-search.js"></script>',
    },
    // Vercel serves it for any missing path at any depth: every URL in it is absolute (the shell's are)
    '404.html': {
        title: 'This page is not here | StickerHunt',
        body: `<section><h1>This page is not here</h1><p class="intro">The address may be old or mistyped. Find a club, a city or a country instead.</p><form class="find find--page" role="search" action="/search.html"><label class="visually-hidden" for="nf">Find a club, city or country</label><input id="nf" name="q" type="search" placeholder="Find a club, city or country" autocomplete="off"><button class="btn btn--strong" type="submit">Search</button></form><p class="more"><a href="/collections/">See all collections</a></p></section>`,
        scripts: '',
    },
    // One own sticker that is not on the site (yet): In review / Not accepted. Only its author (and the owner) can read it.
    's.html': {
        title: 'Your sticker | StickerHunt',
        body: `<article class="pin" id="s" hidden></article><div class="task"><p class="muted" id="s-wait">Loading…</p><noscript><p>This page needs JavaScript.</p></noscript></div>`,
        scripts: '<script defer src="/js/v3-s.js"></script>',
    },
};
export function renderAppPagesV3() {
    return Object.entries(APP_PAGES).map(([path, p]) => ({ path, html: replacePlaceholders(loadPage('app.html'), common({
        PAGE_TITLE: escapeHtml(p.title), META_DESCRIPTION: '', CANONICAL_URL: `${BASE_URL}/${path}`, OG_IMAGE: 'https://stickerhunt.club/metash.png',
        MULTILINGUAL_META: '', LCP_PRELOAD: '', NOINDEX_TAG: '<meta name="robots" content="noindex, follow">',
        BODY: p.body, SCRIPTS: p.scripts,
    })) }));
}

// ─── about / terms / privacy (indexed text pages, 01.12) ──────────────────────
// The text lives in templates/v3/content/<name>.html (moved once from the old pages); titles and descriptions are the
// old pages' own, so nothing changes for search but the look. /about.html had 27 impressions at position 4.4 (GSC 90 d).
const CONTENT_PAGES = {
    'about.html': { name: 'about', crumb: 'About', title: 'About StickerHunt — Football Sticker Database',
        description: 'Learn about StickerHunt — the global football sticker database with thousands of stickers from clubs worldwide, photographed on the street.',
        after: '<p class="more"><a href="/collections/">See all collections</a></p>' }, // quizzes unlinked until they are redone (Victor 01.12)
    'terms.html': { name: 'terms', crumb: 'Terms', title: 'Terms of Service - StickerHunt',
        description: 'Terms of use for StickerHunt — the community football sticker database, quiz and battle mode.' },
    'privacy.html': { name: 'privacy', crumb: 'Privacy', title: 'Privacy Policy - StickerHunt',
        description: 'How StickerHunt handles your data: what we store for accounts, uploads and gameplay, and how to delete it.' },
    // Owner only (Victor 01.12): noindex, not linked except the owner's avatar menu; anyone else sees "This page is not here".
    // Drawn in the browser from /search-index.json + stickers.found (js/v3-stats.js); that data is public anyway.
    'stickerstat.html': { crumb: 'Statistics', title: 'Statistics | StickerHunt', description: '', noindex: true,
        body: `<div class="task"><p class="muted" id="st-wait">Loading…</p></div><section class="stats" hidden><h1>Statistics</h1><p class="intro" id="st-sum">&nbsp;</p>
<h2>Stickers</h2><figure class="st-chart" id="st-chart"><p class="muted">Loading…</p></figure>
<div class="st-cols"><section><h2>Clubs</h2><ul class="part" id="st-clubs"></ul></section><section><h2>Countries</h2><ul class="part" id="st-countries"></ul></section></div>
<noscript><p>The statistics need JavaScript. <a href="/collections/">See all collections</a></p></noscript></section>`,
        scripts: '<script defer src="/js/v3-stats.js"></script>' },
};
export function renderContentPagesV3() {
    return Object.entries(CONTENT_PAGES).map(([path, p]) => {
        const text = p.body ? '' : readFileSync(join(ROOT, 'templates', 'v3', 'content', `${p.name}.html`), 'utf8').trim();
        const canonicalUrl = `${BASE_URL}/${path}`;
        return { path, html: replacePlaceholders(loadPage('app.html'), common({
            PAGE_TITLE: escapeHtml(p.title), META_DESCRIPTION: escapeHtml(p.description), CANONICAL_URL: canonicalUrl,
            OG_IMAGE: 'https://stickerhunt.club/metash.png', MULTILINGUAL_META: '', LCP_PRELOAD: '',
            NOINDEX_TAG: p.noindex ? '<meta name="robots" content="noindex, follow">' : '',
            BODY: p.noindex ? p.body : crumbs([{ text: 'Home', url: '/' }, { text: p.crumb }]) + (p.body || `<article class="prose">${text}${p.after || ''}</article>`), // owner page: no crumbs, so others see a bare "not here"
            SCRIPTS: p.scripts || '',
        })) };
    });
}

// ─── all collections (/collections/) and the search index ────────────────────

/**
 * Every club, country and city that has a page, with its count and three newest stickers. Grouping is the one the
 * pages use: club_id; the club's country; a city = first part of `location`, only slugs that have /cities/<slug>.html.
 * ctx: { stickers (approved: id, club_id, image_url, location), clubs (id, name, country), countryPages: Set<CODE>,
 *        cityPages: Set<slug>, cityCountry: Map<slug, CODE> }
 */
export function collectionsList({ stickers, clubs, countryPages, cityPages, cityCountry, cityIcons = new Map() }) {
    const clubById = new Map(clubs.map(c => [c.id, c])), groups = new Map();
    const add = (k, key, make, s) => {
        let g = groups.get(k + ':' + key);
        if (!g) groups.set(k + ':' + key, g = { k, key, ...make(), n: 0, newest: s.id, stickers: [] });
        g.n++; if (s.image_url && g.stickers.length < 3) g.stickers.push(s);
    };
    for (const s of stickers.slice().sort((a, b) => b.id - a.id)) { // newest first: the first three seen are the cover
        const club = clubById.get(s.club_id), code = club?.country?.toUpperCase();
        if (club) add('club', club.id, () => ({ url: `/clubs/${club.id}.html`, name: nfc(stripEmoji(club.name)), cc: code || '', icon: club.icon_url || null }), s);
        if (code && countryPages.has(code)) add('country', code, () => ({ url: `/countries/${code}.html`, name: getCountryName(code), cc: code }), s);
        const city = cityName(s.location), slug = city && cityToSlug(city);
        if (slug && cityPages.has(slug)) add('city', slug, () => ({ url: `/cities/${slug}.html`, name: nfc(city), cc: cityCountry.get(slug) || '', icon: cityIcons.get(slug) || null }), s);
    }
    // A to Z: a new sticker must not reshuffle /collections/2.html… (JS sorts by size on top of it)
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name, 'en') || a.k.localeCompare(b.k));
}

const KIND_NAME = { club: 'Club', country: 'Country', city: 'City' };
const colCard = g => collectionCard({ url: g.url, title: (g.k === 'club' ? flagSpan(g.cc) : '') + escapeHtml(g.name),
    line: `${KIND_NAME[g.k]}, ${plural(g.n, 'sticker')}`, stickers: g.stickers, icon: g.k === 'club' ? 'crest' : g.k === 'city' ? 'pin' : 'flag', flag: g.cc, iconUrl: g.icon });

/** /search-index.json for the top-bar suggestions, /search.html and the /collections/ filters (js/v3-search.js). */
export function searchIndex(list) {
    // thumbnails share a prefix and a suffix: the file carries them once ({p}{tail}{s})
    const sample = getThumbnailUrl('https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/X/Y.jpg'), at = sample.indexOf('X/Y');
    const p = sample.slice(0, at), sfx = sample.slice(at + 3);
    const tail = s => { const u = getThumbnailUrl(s.image_url); return u.startsWith(p) && u.endsWith(sfx) ? u.slice(p.length, u.length - sfx.length) : u; };
    const f = Object.fromEntries([...new Set(list.map(g => g.cc).filter(Boolean))].map(c => [c, getCountryFlag(c)]));
    // 8th field: crest / coat of arms file under {i} (own Storage only, as collectionCard), '' when there is none
    const i = 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/icons/';
    const ico = g => g.icon && g.icon.startsWith(i) ? g.icon.slice(i.length) : '';
    return JSON.stringify({ p, s: sfx, f, i, items: list.map(g => [g.k, g.key, g.name, g.cc, g.n, g.newest, g.stickers.map(tail), ico(g)]) });
}

/** /collections/ (folder: page 1 → collections/index.html, page n → collections/<n>.html), 24 cards a page. */
export function renderCollectionsPagesV3({ list }) {
    const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
    const pageUrl = n => n === 1 ? '/collections/' : `/collections/${n}.html`;
    const count = k => list.filter(g => g.k === k).length;
    return Array.from({ length: pages }, (_, i) => {
        const page = i + 1, shown = list.slice(i * PAGE_SIZE, page * PAGE_SIZE);
        const [titleRaw, descriptionRaw] = paged('All collections of football stickers | StickerHunt',
            `Football stickers found on the street, by club, country and city: ${count('club')} clubs, ${count('country')} countries, ${count('city')} cities.`, page, pages);
        const pager = pages > 1 ? `<nav class="pager" data-pager aria-label="Pages">${pagerNumbers(page, pages)
            .map(n => n === null ? '<span aria-hidden="true">…</span>' : n === page ? `<span aria-current="page">${n}</span>` : `<a href="${pageUrl(n)}">${n}</a>`).join('')}</nav>` : '';
        const canonicalUrl = BASE_URL + pageUrl(page), top = shown.find(g => g.stickers.length);
        return { path: page === 1 ? 'collections/index.html' : `collections/${page}.html`, html: replacePlaceholders(loadPage('collections.html'), common({
            PAGE_TITLE: escapeHtml(titleRaw), META_DESCRIPTION: escapeHtml(descriptionRaw), CANONICAL_URL: canonicalUrl,
            OG_IMAGE: top ? cleanTrailingQuery(getOptimizedImageUrl(top.stickers[0].image_url)) : 'https://stickerhunt.club/metash.png',
            MULTILINGUAL_META: '', LCP_PRELOAD: '',
            SCHEMA_JSON_LD: `<script type="application/ld+json">\n    ${jsonLdPayload({ "@context": "https://schema.org", "@type": "CollectionPage", "name": titleRaw, "description": descriptionRaw, "url": canonicalUrl,
                "isPartOf": { "@type": "WebSite", "name": "StickerHunt", "url": "https://stickerhunt.club" } }, '    ')}\n    </script>`,
            BREADCRUMB_SCHEMA: generateBreadcrumbSchema([{ text: 'Collections', url: '/collections/' }, ...(page === 1 ? [] : [{ text: `Page ${page}`, url: pageUrl(page) }])]),
            CRUMBS: crumbs([{ text: 'Home', url: '/' }, ...(page === 1 ? [{ text: 'Collections' }] : [{ text: 'Collections', url: '/collections/' }, { text: `Page ${page}` }])]),
            CARDS: shown.map(colCard).join(''), PAGER: pager,
        })) };
    });
}
