import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { stripMetadata } from '../supabase/functions/approve-sticker/strip-metadata.ts';

// A member's phone photo carries GPS, time and device in its metadata. approve-sticker makes the file public, so
// nothing but the picture, its colour profile and its rotation may get through.

const text = s => [...s].map(c => c.charCodeAt(0));
const be32 = v => [v >>> 24, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const strip = bytes => Array.from(stripMetadata(Uint8Array.from(bytes)));
const has = (bytes, s) => Buffer.from(bytes).includes(s);
const SECRET = 'SECRET-GPS';

// EXIF (TIFF part) with a device name, the rotation and a GPS pointer, then the secret
const tiff = (turn, le = false) => {
    const n = (v, size) => { const b = be32(v).slice(4 - size); return le ? b.reverse() : b; };
    return [text(le ? 'II' : 'MM'), n(42, 2), n(8, 4), n(3, 2),
        n(0x010f, 2), n(2, 2), n(10, 4), n(50, 4),
        n(0x0112, 2), n(3, 2), n(1, 4), n(turn, 2), 0, 0,
        n(0x8825, 2), n(4, 2), n(1, 4), n(50, 4),
        n(0, 4), text(SECRET)].flat();
};
const turnOnly = turn => [...text('MM'), 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, turn, 0, 0, 0, 0, 0, 0];

describe('stripMetadata: JPEG', () => {
    const seg = (marker, ...data) => { const d = data.flat(); return [0xff, marker, (d.length + 2) >> 8, (d.length + 2) & 255, ...d]; };
    const exif = (turn, le) => seg(0xe1, text('Exif\0\0'), tiff(turn, le));
    const SOI = [0xff, 0xd8], EOI = [0xff, 0xd9];
    const JFIF = seg(0xe0, text('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0);
    const ICC = seg(0xe2, text('ICC_PROFILE\0'), 1, 1, text('profile'));
    const ADOBE = seg(0xee, text('Adobe'), 0, 100, 0, 0, 0, 0, 1);
    const TABLES = [...seg(0xdb, 0, 1, 2), ...seg(0xc0, 8, 0, 1, 0, 1, 1), ...seg(0xc4, 0, 3)];
    const SCAN = [...seg(0xda, 1, 1, 0), 0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56];
    const PICTURE = [...TABLES, ...SCAN];

    it('removes every metadata block and everything after the end of the image', () => {
        const out = strip([...SOI, ...JFIF, ...exif(1), ...seg(0xe1, text('http://ns.adobe.com/xap/1.0/\0' + SECRET)),
            ...seg(0xed, text('Photoshop 3.0\0' + SECRET)), ...seg(0xe2, text('MPF\0' + SECRET)), ...seg(0xe5, text(SECRET)),
            ...seg(0xfe, text(SECRET)), ...ICC, ...ADOBE, ...PICTURE, ...EOI, ...SOI, ...exif(1), ...PICTURE, ...EOI, ...text(SECRET)]);
        expect(out).toEqual([...SOI, ...JFIF, ...ICC, ...ADOBE, ...PICTURE, ...EOI]); // picture and colours byte for byte
    });

    it('keeps the rotation, and nothing else, from the EXIF block', () => {
        for (const turn of [2, 3, 6, 8]) for (const le of [false, true]) {
            expect(strip([...SOI, ...exif(turn, le), ...PICTURE, ...EOI])).toEqual([...SOI, ...seg(0xe1, text('Exif\0\0'), turnOnly(turn)), ...PICTURE, ...EOI]);
        }
    });

    it('drops an EXIF block it cannot read, and the thumbnail of the JFIF header', () => {
        for (const broken of [seg(0xe1, text('Exif\0')), seg(0xe1, text('Exif\0\0MM'), 0, 42, 255, 255, 255, 255, text(SECRET)), exif(9)]) {
            expect(strip([...SOI, ...broken, ...PICTURE, ...EOI])).toEqual([...SOI, ...PICTURE, ...EOI]);
        }
        const thumb = seg(0xe0, text('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 1, 4, text(SECRET + '12'));
        expect(strip([...SOI, ...thumb, ...PICTURE, ...EOI])).toEqual([...SOI, ...JFIF, ...PICTURE, ...EOI]);
    });

    it('reads a progressive file to its last scan, metadata between the scans included', () => {
        const out = strip([...SOI, ...PICTURE, ...seg(0xfe, text(SECRET)), ...seg(0xc4, 1, 4), ...SCAN, ...EOI]);
        expect(out).toEqual([...SOI, ...PICTURE, ...seg(0xc4, 1, 4), ...SCAN, ...EOI]);
    });

    it('closes a file that ends early, wherever it is cut after the picture has begun', () => {
        const head = [...SOI, ...exif(1), ...TABLES], whole = [...head, ...SCAN, ...exif(1)];
        const begun = head.length + seg(0xda, 1, 1, 0).length;
        for (let cut = 0; cut <= begun; cut++) expect(() => strip(whole.slice(0, cut)), `cut at ${cut}`).toThrow();
        for (let cut = begun + 1; cut <= whole.length; cut++) {
            const out = strip(whole.slice(0, cut)), kept = [...SOI, ...TABLES, ...whole.slice(head.length, Math.min(cut, head.length + SCAN.length))];
            if (kept.at(-1) === 0xff) kept.pop(); // half a marker
            expect(out, `cut at ${cut}`).toEqual([...kept, ...EOI]);
        }
    });

    it('skips stray bytes between the blocks, also the rest of an EXIF block with a wrong length', () => {
        const short = exif(1); short[3] = 12;
        for (const stray of [[0, 0], text(SECRET), [0xff, 0x00, 7], [0xff, 0x10, 7], [0xff, 0xe1, 0, 0, ...text(SECRET)], short]) {
            expect(strip([...SOI, ...stray, ...PICTURE, ...stray.slice(0, 2), ...EOI]).slice(0, 2 + PICTURE.length)).toEqual([...SOI, ...PICTURE]);
            expect(has(strip([...SOI, ...ICC, ...stray, ...PICTURE, ...EOI]), SECRET)).toBe(false);
        }
    });

    it('accepts the file that the live check approves on the real function', () => {
        const live = readFileSync(join(process.cwd(), 'supabase/tests/approve_sticker_live_check.py'), 'utf8');
        const jpeg = [...Buffer.from(live.match(/^JPEG = base64\.b64decode\("([^"]+)"\)/m)[1], 'base64')];
        expect(strip(jpeg)).toEqual([...jpeg.slice(0, 89), ...jpeg.slice(101)]); // it has 12 stray bytes where the frame header should be
    });
});

describe('stripMetadata: PNG and WebP under a .jpg name', () => {
    const chunk = (type, data) => { const body = [...text(type), ...data]; return [...be32(data.length), ...body, ...be32(crc32(Uint8Array.from(body)))]; };
    const SIG = [0x89, ...text('PNG\r\n'), 0x1a, 0x0a], IEND = chunk('IEND', []);
    const HEAD = [...SIG, ...chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]), ...chunk('iCCP', text('profile'))];
    const IDAT = chunk('IDAT', [1, 2, 3, 4, 5]);

    const le32 = v => be32(v).reverse();
    const part = (type, data) => [...text(type), ...le32(data.length), ...data, ...(data.length % 2 ? [0] : [])];
    const riff = (...parts) => { const d = parts.flat(); return [...text('RIFF'), ...le32(d.length + 4), ...text('WEBP'), ...d]; };
    const vp8x = flags => part('VP8X', [flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    const VP8 = part('VP8 ', [1, 2, 3]), ICCP = part('ICCP', text('profile'));

    it('leaves files without metadata as they are', () => {
        for (const file of [[...HEAD, ...IDAT, ...IDAT, ...IEND], riff(VP8), riff(vp8x(0x20), ICCP, VP8)]) expect(strip(file)).toEqual(file);
    });

    it('removes the metadata chunks and everything after the end of the image', () => {
        const secrets = ['tEXt', 'zTXt', 'iTXt', 'tIME', 'caBX'].flatMap(t => chunk(t, text(SECRET)));
        expect(strip([...HEAD, ...chunk('eXIf', tiff(1)), ...secrets, ...IDAT, ...secrets, ...IEND, ...text(SECRET)])).toEqual([...HEAD, ...IDAT, ...IEND]);
        const web = [...riff(vp8x(0x2c), ICCP, VP8, part('EXIF', tiff(1)), part('XMP ', text(SECRET)), part('note', text(SECRET))), ...text(SECRET)];
        expect(strip(web)).toEqual(riff(vp8x(0x20), ICCP, VP8));
    });

    it('keeps the rotation, and nothing else, from the EXIF chunk', () => {
        for (const le of [false, true]) {
            expect(strip([...HEAD, ...chunk('eXIf', tiff(6, le)), ...IDAT, ...IEND])).toEqual([...HEAD, ...chunk('eXIf', turnOnly(6)), ...IDAT, ...IEND]);
            for (const start of [[], text('Exif\0\0')]) {
                expect(strip(riff(vp8x(0x0c), VP8, part('EXIF', [...start, ...tiff(6, le)])))).toEqual(riff(vp8x(0x08), VP8, part('EXIF', turnOnly(6))));
            }
        }
    });

    it('closes a PNG that ends early after its last whole block', () => {
        expect(strip([...HEAD, ...IDAT, ...IDAT.slice(0, 9)])).toEqual([...HEAD, ...IDAT, ...IEND]);
    });

    it('refuses a picture block whose length cannot be trusted: metadata may be inside', () => {
        const swallowed = [...IDAT, ...chunk('eXIf', tiff(1))]; swallowed[3] = swallowed.length - 12;
        expect(() => strip([...HEAD, ...swallowed, ...IEND])).toThrow('no readable image data');
        expect(() => strip(riff(VP8).slice(0, -2))).toThrow('no readable image data');
    });
});

describe('stripMetadata: refused files', () => {
    it('refuses files without image data and formats it cannot clean', () => {
        const heic = [0, 0, 0, 24, ...text('ftypheic'), ...text(SECRET)];
        for (const file of [[], [0xff, 0xd8, 0xff, 0xd9], [0x89, ...text('PNG\r\n'), 0x1a, 0x0a], heic, text('GIF89a' + SECRET), text(SECRET)]) {
            expect(() => strip(file)).toThrow('the photo');
        }
    });

    it('gives the same file when it cleans a cleaned one', () => {
        const once = strip([0xff, 0xd8, 0xff, 0xe1, 0, tiff(6).length + 8, ...text('Exif\0\0'), ...tiff(6), 0xff, 0xda, 0, 3, 1, 5, 6]);
        expect(strip(once)).toEqual(once);
    });
});

describe('approve-sticker', () => {
    const fn = readFileSync(join(process.cwd(), 'supabase/functions/approve-sticker/index.ts'), 'utf8');

    it('publishes only the cleaned photo, never the downloaded bytes or a file that was already there', () => {
        expect(fn).toContain('new Blob([stripMetadata(');
        expect(fn.match(/\.upload\([^)]*\)/g)).toEqual(['.upload(dst, photo, { contentType: "image/jpeg", upsert: true })']);
        expect(fn).toContain('if (up.error) {');
    });
});
