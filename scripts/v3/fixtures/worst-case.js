// break-ui worst case for v3 club/sticker pages, fed through the same ctx the live data uses.
//   node scripts/v3/fixtures/worst-case.js  → preview-v3/{clubs,stickers}/9990x.html
import { writeFileSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';
import { renderClubV3, renderStickerV3, renderIdentifyPagesV3 } from '../pages.js';
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'preview-v3');
const IMG = 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/club_759/1785163844484_IMG_1371.jpeg';
const st = (id, club_id, location, image_url = IMG) => ({ id, club_id, image_url, location, rating: 1500, games: 0 });
const longClub = { id: 99901, name: '🇩🇪 FSV Alemannia 1911 e V Mainz-Laubenheim-Weisenau', country: 'DE', city: 'Mainz', icon_url: null, description: null };
const oneClub = { id: 99902, name: '🇬🇧 Jo', country: 'GB', city: null, icon_url: null, description: 'A club. ' };
const emptyClub = { id: 99903, name: '🇪🇸 CD Iruña', country: 'ES', city: 'Pamplona', icon_url: null, description: null };
const wiki = { intro: 'Founded by railway workers, dockers, students of the technical college and members of three gymnastics associations who had been playing an informal version of the game on the meadows outside the town walls since the late eighteen-nineties, the club spent most of its first century moving between the fourth and sixth tiers of the regional league system without ever finding a permanent ground of its own.' };
const country = Array.from({ length: 1473 }, (_, i) => st(200000 + i, 500 + (i % 40), i % 3 ? 'Llanfairpwllgwyngyll, United Kingdom' : null));
const countryClubs = Array.from({ length: 40 }, (_, i) => ({ id: 500 + i, name: i % 2 ? '🇩🇪 Borussia Mönchengladbach-Rheydt Amateure' : '🇩🇪 VfB', country: 'DE' }));
const w = (dir, id, html) => { mkdirSync(join(OUT, dir), { recursive: true }); writeFileSync(join(OUT, dir, `${id}.html`), html); };
w('clubs', 99901, renderClubV3({ club: longClub, wiki, stickers: Array.from({ length: 1284 }, (_, i) => st(300000 + i, 99901, i % 2 ? 'Llanfairpwllgwyngyll, United Kingdom' : null, i === 1 ? null : IMG)), countryStickers: country, countryClubs }));
w('clubs', 99902, renderClubV3({ club: oneClub, wiki: null, stickers: [st(1, 99902, 'Ab, United Kingdom')], countryStickers: [st(1, 99902, 'Ab, United Kingdom')], countryClubs: [oneClub] }));
w('clubs', 99903, renderClubV3({ club: emptyClub, wiki: null, stickers: [], countryStickers: [], countryClubs: [emptyClub] }));
w('stickers', 99904, renderStickerV3({ sticker: { ...st(99904, 99901, 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch, United Kingdom'), found: '2025-07-28', city_slug: 'x' }, club: longClub, wiki,
  clubStickers: [st(99904, 99901, null)], cityStickers: country.slice(0, 2), countryStickers: country, clubsById: new Map(countryClubs.map(c => [c.id, c])), cityPage: 'x' }));
// Club unknown: no location, no author (FK SET NULL), a long city, a long author name; 61 of them → 3 numbered pages.
const unknown = Array.from({ length: 61 }, (_, i) => ({ ...st(400000 + i, null, i % 4 === 0 ? null : 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch, United Kingdom', i === 3 ? null : IMG) }));
w('stickers', 99905, renderStickerV3({ sticker: { ...unknown[1], id: 99905, found: '2025-05-02', author_id: 'u1' }, club: null, author: { display_name: 'Maximilian-Alexander von Hohenzollern-Sigmaringen', handle: 'max_h' }, unknownStickers: unknown }));
w('stickers', 99906, renderStickerV3({ sticker: { ...unknown[0], id: 99906 }, club: null, author: null, unknownStickers: [] }));
for (const p of renderIdentifyPagesV3({ stickers: unknown })) { mkdirSync(join(OUT, dirname(p.path)), { recursive: true }); writeFileSync(join(OUT, p.path), p.html); }
mkdirSync(join(OUT, 'identify-empty'), { recursive: true });
writeFileSync(join(OUT, 'identify-empty', 'index.html'), renderIdentifyPagesV3({ stickers: [] })[0].html);
console.log('worst-case fixtures rendered');
import { renderQuizzesV3 } from '../pages.js';
mkdirSync(join(OUT, 'quizzes'), { recursive: true });
writeFileSync(join(OUT, 'quizzes', 'index.html'), renderQuizzesV3({ stickers: [st(1, 1, null), st(2, 2, null)] }));
mkdirSync(join(OUT, 'quizzes-nophoto'), { recursive: true });
writeFileSync(join(OUT, 'quizzes-nophoto', 'index.html'), renderQuizzesV3({ stickers: [] }));
