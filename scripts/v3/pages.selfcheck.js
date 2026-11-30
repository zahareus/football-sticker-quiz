// node scripts/v3/pages.selfcheck.js — smallest checks for the non-trivial helpers in pages.js
import assert from 'assert';
import { trimToSentences, pagerNumbers, stickerTile, clubPageCount, renderStickerV3, renderIdentifyPagesV3 } from './pages.js';
const long = 'Foo F.C. is a club. ' + 'Bar baz qux. '.repeat(30);
assert.ok(trimToSentences(long).startsWith('Foo F.C. is a club.'), 'abbreviation must not cut text');
assert.ok(trimToSentences(long).length <= 320);
assert.strictEqual(trimToSentences('Short one.'), 'Short one.');
assert.ok(trimToSentences('x'.repeat(400)).endsWith('…'));
assert.deepStrictEqual(pagerNumbers(5, 56), [1, null, 4, 5, 6, null, 56]);
assert.deepStrictEqual(pagerNumbers(1, 3), [1, 2, 3]);
assert.deepStrictEqual(pagerNumbers(1, 7), [1, 2, null, 7]);
assert.ok(!stickerTile({ id: 1, image_url: null, location: null }, { name: 'X', country: 'NED' }).includes('src="null"'));
// page 1 holds 23 + the add tile, later pages 24
assert.deepStrictEqual([0, 1, 23, 24, 47, 48, 64].map(clubPageCount), [1, 1, 1, 2, 2, 3, 3]);
// club_id NULL: the sticker page renders without a club, author name is escaped, /identify/ is oldest-first and a folder
const u = (id) => ({ id, club_id: null, image_url: 'https://x/a.jpg', location: null });
const unk = renderStickerV3({ sticker: { ...u(7), author_id: 'a' }, club: null, author: { display_name: '<b>x</b>', handle: null }, unknownStickers: [u(9), u(8)] });
assert.ok(unk.includes('<h1>Which club is this?</h1>') && unk.includes('&lt;b&gt;x&lt;/b&gt;') && !unk.includes('<b>x</b>'));
const idf = renderIdentifyPagesV3({ stickers: [u(30), u(10), u(20)] });
assert.strictEqual(idf[0].path, 'identify/index.html');
assert.ok(idf[0].html.indexOf('/stickers/10.html') < idf[0].html.indexOf('/stickers/30.html'), 'waiting longest first');
assert.strictEqual(renderIdentifyPagesV3({ stickers: [] }).length, 1, 'empty list keeps its page');
console.log('pages selfcheck ok');
