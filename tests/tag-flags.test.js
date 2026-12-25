import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';

// England, Scotland and Wales: a black flag followed by invisible tag characters.
const src = readFileSync(new URL('../js/v3-app.js', import.meta.url), 'utf8');
const SH = {};
new Function('SH', src.split('\n').filter(l => /^\s*SH\.(noFlag|fold|flagOf|clubKey) = /.test(l)).join('\n'))(SH);
const flag = code => '\u{1F3F4}' + [...code].map(c => String.fromCodePoint(0xE0000 + c.charCodeAt(0))).join('') + '\u{E007F}';

describe('club names without the flag', () => {
    it('leaves nothing invisible after the flags of England, Scotland and Wales', () => {
        for (const code of ['gbeng', 'gbsct', 'gbwls']) expect(SH.noFlag(flag(code) + ' Chelsea FC')).toBe('Chelsea FC');
        expect(SH.fold(flag('gbsct') + ' Celtic FC')).toBe('celtic fc');
        expect(SH.noFlag('🇩🇪 1. FC Köln')).toBe('1. FC Köln');
    });
    it('finds the flag itself, whatever kind it is', () => {
        for (const code of ['gbeng', 'gbsct', 'gbwls']) expect(SH.flagOf(flag(code) + ' Chelsea FC')).toBe(flag(code));
        expect(SH.flagOf('🇩🇪 1. FC Köln')).toBe('🇩🇪');
        for (const none of ['Chelsea FC', '\u{1F3F4} Pirates', '', null]) expect(SH.flagOf(none)).toBe('');
    });
    it('matches a typed name whatever way its accents and spaces are stored', () => {
        expect(SH.clubKey('🇩🇪\u00A01 FC Ko\u0308ln')).toBe(SH.clubKey(' 1  FC K\u00F6ln '));
        expect(SH.clubKey('1 FC Koln')).not.toBe(SH.clubKey('1 FC K\u00F6ln'));
    });
});
