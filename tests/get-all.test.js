import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

// SH.getAll of js/v3-app.js against an API that never returns more than 1000 rows
const src = readFileSync(new URL('../js/v3-app.js', import.meta.url), 'utf8');
const load = total => {
    const SH = { calls: 0 };
    SH.get = async path => {
        SH.calls++;
        const [, limit, offset] = path.match(/&limit=(\d+)&offset=(\d+)$/).map(Number);
        return Array.from({ length: Math.max(0, Math.min(total - offset, limit, 1000)) }, (_, i) => offset + i);
    };
    new Function('SH', src.slice(src.indexOf('SH.getAll = '), src.indexOf("// A collection's icon")))(SH);
    return SH;
};

describe('SH.getAll', () => {
    it.each([[0, 1], [918, 1], [1000, 2], [1001, 2], [2300, 3]])('%i rows in %i requests', async (total, calls) => {
        const SH = load(total);
        expect(await SH.getAll('clubs?select=id&order=id')).toEqual(Array.from({ length: total }, (_, i) => i));
        expect(SH.calls).toBe(calls);
    });
});
