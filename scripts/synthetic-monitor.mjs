#!/usr/bin/env node
/**
 * Synthetic production monitor.
 *
 * Loads every key page of the LIVE site in a real (headless) browser and asserts
 * it actually works — not just HTTP 200, but: no JS init failure, no critical
 * console errors, and the page's main content actually rendered. Client-rendered
 * pages (rating, catalogue, quiz, ...) can return 200 while being completely broken
 * (e.g. "Initialization error"), so a real browser is the only honest check.
 *
 * On ANY failure it sends ONE Telegram alert (Самаритянин bot) and exits non-zero
 * so the GitHub Actions run is also marked red. All-green = silent (no spam).
 *
 * Env:
 *   BASE_URL            (default https://stickerhunt.club)
 *   TELEGRAM_BOT_TOKEN  (required to actually send the alert)
 *   TELEGRAM_CHAT_ID    (default 292048 — Victor)
 *
 * Run:  node scripts/synthetic-monitor.mjs
 */

import * as pw from 'playwright';
import { cityToSlug } from './seo-helpers.js';
const chromium = pw.chromium || (pw.default && pw.default.chromium);

const BASE = (process.env.BASE_URL || 'https://stickerhunt.club').replace(/\/$/, '');
const TG_TOKEN = process.env.TELEGRAM_BOT_TOKEN || '';
const TG_CHAT = process.env.TELEGRAM_CHAT_ID || '292048';
const SB_URL = process.env.SUPABASE_URL || '';
const SB_KEY = process.env.SUPABASE_ANON_KEY || '';

// Data check (048, 15.12.2026): an approved sticker with a location must have city_slug, otherwise it has no
// city-map marker, no city follow and no city link. 048's trigger sets it (creating the city). Not a site outage:
// it goes out as its own quiet message once a day (the 06:23 UTC run or a manual run) and never fails the monitor.
// Locations whose city slugs to nothing (non-Latin names) are expected NULLs and are left out.
async function checkCitySlugs() {
    if (!SB_URL || !SB_KEY) { console.warn('SUPABASE_URL/ANON_KEY not set, city check skipped'); return null; }
    try {
        const r = await fetch(`${SB_URL}/rest/v1/stickers?select=id,location&status=eq.approved&location=not.is.null&city_slug=is.null&order=id&limit=200`,
            { headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` } });
        if (!r.ok) return `query HTTP ${r.status}`;
        const bad = (await r.json()).filter((x) => cityToSlug((x.location || '').split(',')[0].trim()));
        return bad.length ? `${bad.length} approved stickers with a city in their location but no city_slug, e.g. #${bad.slice(0, 10).map((x) => x.id).join(', #')}` : '';
    } catch (e) {
        return `query failed: ${e.message}`;
    }
}

// Every account must have a profile: the signup trigger (035) only warns when it fails, and then the member cannot
// post. Same daily quiet message. Counts only: this repo's Actions logs are public.
async function checkProfiles() {
    const key = process.env.SUPABASE_SERVICE_KEY;
    if (!SB_URL || !key) { console.warn('SUPABASE_SERVICE_KEY not set, profile check skipped'); return null; }
    const headers = { apikey: key, Authorization: `Bearer ${key}` };
    try {
        let users = 0, bad = 0;
        for (let page = 1; ; page++) {
            const u = await fetch(`${SB_URL}/auth/v1/admin/users?page=${page}&per_page=100`, { headers });
            if (!u.ok) return `profile check: users HTTP ${u.status}`;
            const ids = (await u.json()).users.map((x) => x.id);
            if (!ids.length) break;
            const p = await fetch(`${SB_URL}/rest/v1/profiles?select=id&id=in.(${ids.join(',')})`, { headers });
            if (!p.ok) return `profile check: profiles HTTP ${p.status}`;
            users += ids.length;
            bad += ids.length - (await p.json()).length;
        }
        if (!users) return 'profile check: no accounts returned';
        return bad ? `${bad} of ${users} accounts have no profile` : '';
    } catch (e) {
        return `profile check failed: ${e.name}`; // not e.message: it can quote a header, and the key is one
    }
}

// Sentinels that mean "this page rendered an error to the user".
const ERROR_TEXT = [
    'Initialization error',
    'cannot be loaded',
    'Cannot load',
    'Error: Cannot',
    'Access Denied', // only flagged where it shouldn't appear (see allowAccessDenied)
    'Something went wrong',
    'Failed to load'
];

// Console error substrings that indicate a real breakage (not 3rd-party noise).
const CRITICAL_CONSOLE = [
    'SharedUtils not loaded',
    'failed to initialize',
    'is not defined',
    'is not a function',
    'Uncaught',
    'ReferenceError',
    'TypeError',
    'SyntaxError'
];

// Each check: { name, path, expect?: cssSelector that must be present & visible,
//   expectText?: substring that must appear in body, allowAccessDenied?: bool }
const CHECKS = [
    // 3.0 (launch 2026-12): new home/collections/profile/add pages; old URLs redirect (vercel.json) and are checked as redirects.
    { name: 'Homepage',     path: '/',                 expect: 'ul.grid a[href*="/stickers/"]', expectText: 'Your club on the streets' },
    { name: 'Collections',  path: '/collections/',     expect: 'a[href*="/clubs/"]' },
    { name: 'Search',       path: '/search.html?q=benfica', softContent: true },
    { name: 'Rating',       path: '/rating.html',      expect: '#rating-content a[href*="/stickers/"], #rating-content img' },
    { name: 'Leaderboard',  path: '/leaderboard.html', expectText: 'Leaderboard' },
    { name: 'Battle',       path: '/battle.html',      softContent: true },
    { name: 'Sticker stats',path: '/stickerstat.html', softContent: true },
    // auth-gated: a sign-in prompt is fine, only a JS crash is not
    { name: 'Profile (me)', path: '/me.html',          softContent: true, allowAccessDenied: true },
    { name: 'Add a sticker',path: '/add.html',         softContent: true, allowAccessDenied: true },
    // redirected old URLs must land on a working page
    { name: 'Old catalogue',path: '/catalogue.html',   expect: 'a[href*="/clubs/"]' },
    { name: 'Old quiz',     path: '/quiz.html',        expect: 'h1' }, // 307 → / since 22.12.2026 (quizzes off)
    { name: 'Old upload',   path: '/upload.html',      softContent: true, allowAccessDenied: true },
    // static pre-rendered pages: 200 with an <h1>
    { name: 'Sticker page (static)', path: '/stickers/3699.html', expect: 'h1' },
    { name: 'Club page (static)',    path: '/clubs/880.html',     expect: 'h1' },
    { name: 'Country page (static)', path: '/countries/DEU.html', expect: 'h1' },
];

async function runCheck(browser, check) {
    const page = await browser.newPage();
    const consoleErrors = [];
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push('PAGEERROR: ' + e.message));

    const failures = [];
    const url = BASE + check.path;
    try {
        const resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 25000 });
        if (!resp || resp.status() >= 400) {
            failures.push(`HTTP ${resp ? resp.status() : 'no-response'}`);
        }
        // Let client JS run (init + first data fetch).
        await page.waitForTimeout(3500);

        const body = await page.evaluate(() => document.body ? document.body.innerText : '');

        // Error sentinels in visible text.
        for (const sentinel of ERROR_TEXT) {
            if (sentinel === 'Access Denied' && check.allowAccessDenied) continue;
            if (body.includes(sentinel)) failures.push(`page shows "${sentinel}"`);
        }

        // Critical console errors.
        const crit = consoleErrors.filter((e) => CRITICAL_CONSOLE.some((p) => e.includes(p)));
        if (crit.length) failures.push(`console: ${crit.slice(0, 2).join(' | ').slice(0, 200)}`);

        // Positive content.
        if (check.expect) {
            const found = await page.evaluate((sel) => !!document.querySelector(sel), check.expect);
            if (!found) failures.push(`missing expected content (${check.expect})`);
        }
        if (check.expectText && !body.includes(check.expectText)) {
            failures.push(`missing expected text "${check.expectText}"`);
        }
        if (check.softContent && body.trim().length < 40) {
            failures.push('page is blank');
        }
    } catch (err) {
        failures.push('load error: ' + (err.message || String(err)).slice(0, 160));
    } finally {
        await page.close();
    }
    return { name: check.name, path: check.path, ok: failures.length === 0, failures };
}

async function sendTelegram(text) {
    if (!TG_TOKEN) {
        console.error('TELEGRAM_BOT_TOKEN not set — cannot send alert.');
        return;
    }
    const body = new URLSearchParams({
        chat_id: TG_CHAT,
        parse_mode: 'HTML',
        disable_web_page_preview: 'true',
        text
    });
    try {
        const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: body.toString()
        });
        if (!r.ok) console.error('Telegram send failed:', r.status, await r.text());
    } catch (e) {
        console.error('Telegram send exception:', e.message);
    }
}

(async () => {
    console.log(`🔎 Synthetic monitor → ${BASE}`);
    const browser = await chromium.launch();
    const results = [];
    for (const check of CHECKS) {
        let r = await runCheck(browser, check);
        // Retry once before declaring broken — kills transient network/CDN blips
        // so we don't cry wolf, while still catching real breakage.
        if (!r.ok) {
            await new Promise((res) => setTimeout(res, 2500));
            r = await runCheck(browser, check);
        }
        results.push(r);
        console.log(`${r.ok ? '✅' : '❌'} ${r.name} (${r.path})${r.ok ? '' : ' — ' + r.failures.join('; ')}`);
    }
    await browser.close();
    if (process.env.DATA_CHECKS === 'true') {
        const city = await checkCitySlugs();
        console.log(city ? `ℹ️ Cities: ${city}` : '✅ Cities: every located sticker has a city');
        if (city) await sendTelegram(`ℹ️ <b>StickerHunt data</b>: ${escapeHtml(city)}`);
        const prof = await checkProfiles();
        console.log(prof ? `ℹ️ Profiles: ${prof}` : prof === '' ? '✅ Profiles: every account has one' : 'Profiles: skipped');
        if (prof) await sendTelegram(`ℹ️ <b>StickerHunt data</b>: ${escapeHtml(prof)}`);
    }

    const broken = results.filter((r) => !r.ok);
    if (broken.length === 0) {
        console.log(`\n✅ All ${results.length} checks passed.`);
        return;
    }

    const lines = broken.map((b) => `• <b>${b.name}</b> (${b.path})\n   ${b.failures.map(escapeHtml).join('\n   ')}`);
    const msg = `🚨 <b>StickerHunt is broken</b> — ${broken.length}/${results.length} checks failing\n\n${lines.join('\n\n')}\n\n${BASE}`;
    console.error(`\n❌ ${broken.length}/${results.length} checks failed — sending Telegram alert.`);
    await sendTelegram(msg);
    process.exit(1);
})().catch(async (err) => {
    console.error('Monitor crashed:', err);
    await sendTelegram(`🚨 <b>StickerHunt monitor crashed</b>\n${escapeHtml((err && err.message) || String(err))}`);
    process.exit(2);
});

function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
