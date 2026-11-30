/**
 * Render v3 pages from live data into preview-v3/ (gitignored) through the same build.js the real writers use,
 * so the parity run checks the code that ships. Read-only: public anon key, no RPC writes.
 *   node scripts/v3/preview.js --clubs 12,34 --stickers 3736,4828 [--countries NLD,DEU] [--cities Delft,Lisbon] [--home] [--identify]
 */
import { join } from 'path';
import { ROOT, buildSticker, buildClubs, buildCountries, buildCities, buildHome, buildIdentify } from './build.js';

const OUT = join(ROOT, 'preview-v3');
const argS = k => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1].split(',').filter(Boolean) : []; };

for (const id of argS('--stickers').map(Number).filter(Boolean)) await buildSticker(id, OUT);
if (argS('--clubs').length) await buildClubs(argS('--clubs').map(Number).filter(Boolean), OUT);
if (argS('--countries').length) await buildCountries(argS('--countries'), OUT);
if (argS('--cities').length) await buildCities(argS('--cities'), OUT);
if (process.argv.includes('--home')) await buildHome(OUT);
if (process.argv.includes('--identify')) await buildIdentify(OUT);
