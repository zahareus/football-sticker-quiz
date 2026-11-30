// node scripts/v3/pages.selfcheck.js — smallest checks for the non-trivial helpers in pages.js
import assert from 'assert';
import { trimToSentences, pagerNumbers, stickerTile, clubPageCount } from './pages.js';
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
console.log('pages selfcheck ok');
