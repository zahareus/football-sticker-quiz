// Prints the slugs of scheduled blog posts whose time has come but whose page is not in blog/ yet (one per line).
// --late: posts that were due 3 hours to 3 days ago, page or not; the workflow checks that they answer 200.
// vercel-deploy.yml asks on its cron and starts a page run when there are any. No dependencies: runs without npm install.
import { readFileSync, readdirSync, existsSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const LATE = process.argv.includes('--late');
const madrid = hoursAgo => new Date(Date.now() - hoursAgo * 36e5).toLocaleString('sv-SE', { timeZone: 'Europe/Madrid' }).slice(0, 16); // same rule as isDue in v3/pages.js
for (const f of readdirSync(join(ROOT, 'content', 'blog')).filter(f => f.endsWith('.md'))) {
    const head = readFileSync(join(ROOT, 'content', 'blog', f), 'utf-8').split('\n---')[0];
    const get = k => new RegExp(`^${k}:\\s*(.*?)\\s*$`, 'm').exec(head)?.[1] || '';
    const slug = f.slice(0, -3);
    const at = `${get('date')} ${get('time') || '00:00'}`;
    if (get('draft') === 'true') continue;
    if (LATE ? at <= madrid(3) && at > madrid(72) : at <= madrid(0) && !existsSync(join(ROOT, 'blog', `${slug}.html`))) console.log(slug);
}
