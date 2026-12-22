// A member's free-text location is data: "{{A}}" or "$&" in it must not stop page generation, pull in another
// template value, or trip the corpus guard. The throw on a template placeholder without data must stay.
import { describe, it, expect } from 'vitest';
import { replacePlaceholders } from '../scripts/seo-helpers.js';
import { renderHomeV3, renderStickerV3, renderCityPagesV3, renderIdentifyPagesV3, collectionsList, renderCollectionsPagesV3 } from '../scripts/v3/pages.js';

const CORPUS_GUARD_RE = /\{\{[A-Z0-9_]+\}\}/; // scripts/tests/test-no-raw-placeholders.js

describe('replacePlaceholders', () => {
    it('fills ordinary data exactly', () => {
        expect(replacePlaceholders('<p>{{A}} {{B}}{{C}}{{A}}</p>', { A: 'Paris & co {x}', B: 0, C: null, UNUSED: 'u' }))
            .toBe('<p>Paris & co {x} 0Paris & co {x}</p>');
    });
    it('throws on a template placeholder without data, also next to member text', () => {
        expect(() => replacePlaceholders('{{A}}{{B}}{{C}}{{B}}', { A: 'Paris {{B}}' })).toThrow(/missing data keys: \{\{B\}\}, \{\{C\}\}$/);
    });
    it('keeps $ sequences in a value as they are', () => {
        for (const v of ['$&', '$$', "$'", '$`', '$1']) expect(replacePlaceholders('<{{A}}>', { A: v })).toBe(`<${v}>`);
    });
    it('does not expand a placeholder inside a value', () => {
        expect(replacePlaceholders('{{A}}|{{B}}', { A: '{{B}}', B: 'x' })).toBe('&#123;{B}}|x');
        expect(replacePlaceholders('{{A}}|{{B}}', { B: 'x', A: '{{B}}' })).toBe('&#123;{B}}|x');
    });
    it('encodes for JSON inside a script', () => {
        const html = replacePlaceholders('<script type="application/ld+json">{{J}}</script><p>{{T}}</p>', { J: JSON.stringify({ n: '\\{{A}}' }), T: '{{{A}}}' });
        expect(html).not.toMatch(CORPUS_GUARD_RE);
        expect(JSON.parse(html.match(/<script[^>]*>(.*)<\/script>/)[1])).toEqual({ n: '\\{{A}}' });
        expect(html).toContain('<p>{&#123;{A}}}</p>');
    });
});

const club = { id: 1, name: '🇩🇪 Test FC', country: 'DEU', icon_url: null };
const decode = s => s.replace(/&#123;/g, '{').replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const pagesFor = city => {
    const sticker = (id, extra = {}) => ({ id, club_id: 1, image_url: `https://example.com/s${id}.jpg`, location: `${city}, France`, found: '2026-08-01', latitude: 48.8, longitude: 2.3, clubs: club, ...extra });
    const known = [sticker(10), sticker(11)], unknown = [sticker(20, { club_id: null, clubs: null }), sticker(21, { club_id: null, clubs: null })];
    const cityPages = new Set(['paris-a', 'paris', 'paris-similar-tiles']), stickers = [...known, ...unknown];
    const list = collectionsList({ stickers, clubs: [club], countryPages: new Set(['DEU']), cityPages, cityCountry: new Map() });
    return {
        // six clubs with two stickers each, as in blog.test.js: the home page's Clubs row takes the six biggest
        home: renderHomeV3({ stickers: [1, 2, 3, 4, 5, 6].flatMap(c => [sticker(30 + c, { club_id: c }), sticker(40 + c, { club_id: c })]).concat(unknown[0]), clubs: [club], cityPages }),
        sticker: renderStickerV3({ sticker: known[0], club, wiki: null, clubStickers: known, cityStickers: [known[1]], countryStickers: known, clubsById: new Map([[1, club]]), cityPage: 'paris' }),
        unknownSticker: renderStickerV3({ sticker: unknown[0], club: null, author: null, unknownStickers: unknown }),
        city: renderCityPagesV3({ name: city, slug: 'paris', stickers, clubsMap: { 1: club }, wiki: null })[0].html,
        identify: renderIdentifyPagesV3({ stickers: unknown })[0].html,
        collections: renderCollectionsPagesV3({ list })[0].html,
    };
};

describe('pages with a placeholder-like location', () => {
    // every one of these passes the location check in submit_sticker (migration 043)
    for (const city of ['Paris {{A}}', 'Paris $&', 'Paris {{SIMILAR_TILES}}']) {
        it(`${city}: every page renders, passes the corpus guard and shows the text`, () => {
            for (const [name, html] of Object.entries(pagesFor(city))) {
                expect(html, name).not.toMatch(CORPUS_GUARD_RE);
                expect(decode(html), name).toContain(city);
                for (const [, json] of html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) expect(() => JSON.parse(json), name).not.toThrow();
            }
        });
        it(`${city}: the data the home and city pages carry decodes to the same text`, () => {
            const { home, city: cityHtml } = pagesFor(city);
            const rot = JSON.parse(decode(home.match(/data-rot="([^"]*)"/)[1]));
            expect([...new Set(rot.map(r => r.city))]).toEqual([city]);
            const ld = [...cityHtml.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => JSON.parse(m[1]));
            expect(ld.find(s => s['@type'] === 'CollectionPage').about.name).toBe(city);
        });
    }
});
