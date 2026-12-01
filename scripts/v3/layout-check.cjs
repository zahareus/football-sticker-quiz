// Layout gates on preview-v3 pages: overflow, broken images, font loaded, row bottoms, touch targets; screenshots at 390/1440.
//   node scripts/v3/layout-check.cjs /clubs/759.html /stickers/4765.html
const { chromium } = require('playwright');
const OUT = require('path').join(__dirname, '..', '..', 'preview-v3', 'shots') + '/'; require('fs').mkdirSync(OUT, { recursive: true });
const pages = process.argv.slice(2);
const fs = require('fs'), path = require('path');
const REPO = path.join(__dirname, '..', '..'), PRE = REPO + '/preview-v3';
const STORAGE = 'https://rbmeslzlbsolkxnvesqb.supabase.co/storage/v1/object/public/stickers/';
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.woff2': 'font/woff2', '.webp': 'image/webp', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
async function serve(page) { await page.route('http://sh.local/**', route => {
  const p = decodeURIComponent(new URL(route.request().url()).pathname);
  if (p.startsWith('/img/')) return route.fulfill({ status: 302, headers: { location: STORAGE + p.slice(5) } });
  for (const base of [PRE, REPO]) { const f = path.join(base, p); if (fs.existsSync(f) && fs.statSync(f).isFile()) return route.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || 'application/octet-stream', body: fs.readFileSync(f) }); }
  return route.fulfill({ status: 404, body: 'nf' }); }); }
(async () => {
  const b = await chromium.launch({ channel: 'chrome' }); let bad = 0;
  for (const u of pages) for (const w of [280, 320, 390, 414, 768, 1024, 1440, 1920]) {
    const p = await b.newPage({ viewport: { width: w, height: w < 600 ? 844 : 900 }, deviceScaleFactor: (w === 390 || w === 1440) ? 2 : 1 });
    await serve(p); await p.goto('http://sh.local' + u, { waitUntil: 'networkidle' });
    await p.evaluate(async () => { document.querySelectorAll('img').forEach(i => i.loading = 'eager'); await document.fonts.ready; await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))); });
    const r = await p.evaluate(() => {
      const out = [], vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden';
      if (document.documentElement.scrollWidth > innerWidth) out.push('overflow ' + document.documentElement.scrollWidth);
      // html/body use overflow-x: clip, so page scrollWidth hides text running past the edge: check text blocks too.
      document.querySelectorAll('main p, main h1, main h2, main li, main a, main b, main small').forEach(e => { const cs = getComputedStyle(e);
        if (vis(e) && cs.textOverflow !== 'ellipsis' && cs.webkitLineClamp === 'none' && e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0) out.push(`text overflows <${e.tagName.toLowerCase()}> "${e.textContent.trim().slice(0, 24)}"`); });
      document.querySelectorAll('img').forEach(i => { if (!i.naturalWidth) out.push('broken ' + i.src.split('/').pop()); });
      if (![...document.fonts].some(f => f.family.includes('Epilogue') && f.status === 'loaded')) out.push('epilogue not loaded');
      const lastBottom = e => { let m = 0; e.querySelectorAll('*').forEach(c => { if (vis(c) && (!c.children.length || ['IMG', 'A'].includes(c.tagName))) m = Math.max(m, c.getBoundingClientRect().bottom); }); return Math.round(m || e.getBoundingClientRect().bottom); };
      document.querySelectorAll('ul.grid').forEach(g => { const k = [...g.children].filter(vis), cols = getComputedStyle(g).gridTemplateColumns.split(' ').length;
        for (let i = 0; i < k.length; i += cols) { const row = k.slice(i, i + cols).map(lastBottom); if (Math.max(...row) - Math.min(...row) > 1) out.push('row bottoms ' + row.join(',')); } });
      document.querySelectorAll('a, button').forEach(a => { const r = a.getBoundingClientRect(); if (vis(a) && r.width && (r.height < 24 || r.width < 24) && !a.closest('.crumbs, .foot p, .leaflet-control-attribution')) out.push(`small target ${Math.round(r.width)}x${Math.round(r.height)} "${a.textContent.trim().slice(0, 20)}"`); });
      return [...new Set(out)];
    });
    if (r.length) { bad++; console.log('BAD', u, w, r.slice(0, 6).join(' | ')); }
    if (w === 390 || w === 1440) {
      const h = await p.evaluate(() => document.documentElement.scrollHeight);
      await p.setViewportSize({ width: w, height: Math.min(h, 7000) }); // Chrome refuses captures much taller than this at 2x
      await p.waitForLoadState('networkidle');
      await p.evaluate(async () => { await Promise.all([...document.images].map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))); });
      await p.waitForTimeout(300);
      await p.screenshot({ path: OUT + `${w < 600 ? 'm' : 'd'}-${u.split('/').slice(-2).join('-').replace('.html', '')}.png` });
    }
    await p.close();
  }
  console.log('bad:', bad); await b.close();
})();
