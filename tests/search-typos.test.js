import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

// the real search code of js/v3-app.js, from fold() to match()
const src = readFileSync(new URL('../js/v3-app.js', import.meta.url), 'utf8');
const part = (from, to) => src.slice(src.indexOf(from), src.indexOf(to));
const SH = { noFlag: s => s };
new Function('SH', part('SH.fold = ', 'var index = null;') + part('// Edits between two words', '// Public collections of people, by name.'))(SH);
const items = [['Helmond Sport', 9], ['Sporting de Gijón', 4], ['Sporting CP', 8], ['Chelsea FC', 3], ['FC Schalke 04', 5], ['1. FC Köln', 7], ['Real Madrid CF', 2], ['AFC Ajax', 6], ['FC Rostov', 1], ['AS Saint-Étienne', 4]]
    .map(([name, n]) => ({ name, n, f: SH.fold(name) }));
const names = q => SH.match(items, q).map(x => x.name);

describe('header search', () => {
    it('finds a name with one or two typos, biggest first', () => {
        expect(names('sporitng')).toEqual(['Sporting CP', 'Sporting de Gijón']);
        expect(names('chlesea')).toEqual(['Chelsea FC']);
        expect(names('schlake')).toEqual(['FC Schalke 04']);
        expect(names(' real  madird ')).toEqual(['Real Madrid CF']);
        expect(names('saint-etiene')).toEqual(['AS Saint-Étienne']);
        expect(SH.match(items, 'chlesea').typo).toBe(true);
        expect(SH.match(items, 'chelsea').typo).toBeFalsy();
    });
    it('keeps exact matches as they were and does not guess short or unknown words', () => {
        expect(names('sport')).toEqual(['Sporting CP', 'Sporting de Gijón', 'Helmond Sport']);
        expect(names('koln')).toEqual(['1. FC Köln']);
        expect(names('ajx')).toEqual([]);
        expect(names('boston')).toEqual([]);
        expect(names('x'.repeat(500))).toEqual([]);
        expect(names('qwertyuiop')).toEqual([]);
        expect(names('a b c d e f g')).toEqual([]);
    });
});
