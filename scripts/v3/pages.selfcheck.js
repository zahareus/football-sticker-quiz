// node scripts/v3/pages.selfcheck.js — smallest checks for the non-trivial helpers in pages.js
import assert from 'assert';
import { trimToSentences } from './pages.js';
const long = 'Foo F.C. is a club. ' + 'Bar baz qux. '.repeat(30);
assert.ok(trimToSentences(long).startsWith('Foo F.C. is a club.'), 'abbreviation must not cut text');
assert.ok(trimToSentences(long).length <= 320);
assert.strictEqual(trimToSentences('Short one.'), 'Short one.');
assert.ok(trimToSentences('x'.repeat(400)).endsWith('…'));
console.log('pages selfcheck ok');
