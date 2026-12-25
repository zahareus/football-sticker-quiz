import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

// Until 25.12.2026 the page workflow did not commit the city texts, so new cities lost theirs whenever Wikipedia refused.
describe('city texts from Wikipedia', () => {
    it('the page workflow commits the file they are saved in', () => {
        const yml = readFileSync('.github/workflows/generate-sticker-pages.yml', 'utf-8');
        expect(yml.match(/for p in stickers\/ .*; do/)[0]).toContain(' scripts/city-wiki-cache.json ');
    });
    it('no saved text stops inside a number', () => {
        const cut = Object.entries(JSON.parse(readFileSync('scripts/city-wiki-cache.json', 'utf-8')))
            .filter(([, c]) => /\b(over|about|with|of|\() ?\d{1,2}\.$/.test(c.intro || '')).map(([name]) => name);
        expect(cut).toEqual([]);
    });
});
