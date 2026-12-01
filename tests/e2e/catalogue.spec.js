import { test, expect } from '@playwright/test';

const BASE_URL = process.env.BASE_URL || 'https://stickerhunt.club';

// 3.0 (01.12.2026): catalogue.html is retired (301 to /collections/, ?country= / ?club_id= to the static pages);
// search lives in the top bar (/search-index.json suggestions) and on /search.html.
test.describe('Collections & Search (3.0)', () => {
  test('old catalogue redirects to all collections', async ({ page }) => {
    await page.goto(`${BASE_URL}/catalogue.html`);
    await expect(page).toHaveURL(/\/collections\/$/);
    expect(await page.locator('a.cc').count()).toBeGreaterThan(10);
  });

  test('old catalogue country link redirects to the country page', async ({ page }) => {
    await page.goto(`${BASE_URL}/catalogue.html?country=ENG`);
    await expect(page).toHaveURL(/\/countries\/ENG\.html/); // Vercel keeps the query: …/ENG.html?country=ENG
    await expect(page.locator('nav.crumbs')).toContainText('Home');
  });

  test('top bar search shows suggestions while typing', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${BASE_URL}/`);
    await page.locator('#ns').fill('Arsenal');
    const box = page.locator('#ns-sug');
    await expect(box).toBeVisible({ timeout: 10000 });
    await expect(box.locator('a').first()).toBeVisible();
  });

  test('search page shows results', async ({ page }) => {
    await page.goto(`${BASE_URL}/search.html?q=Arsenal`);
    await expect(page.locator('#sr-h')).toHaveText('Arsenal', { timeout: 10000 });
    await expect(page.locator('main a[href^="/clubs/"]').first()).toBeVisible({ timeout: 10000 });
  });
});

test.describe('Static Pages - SEO & Content', () => {
  test('sticker detail page has proper structure', async ({ page }) => {
    await page.goto(`${BASE_URL}/stickers/100.html`);
    await page.waitForLoadState('domcontentloaded');
    await page.waitForTimeout(2000);

    // Page should have title element (may be hidden, used for SEO)
    const title = await page.title();
    expect(title.length).toBeGreaterThan(0);

    // Page should have content loaded
    const body = await page.locator('body').textContent();
    expect(body.length).toBeGreaterThan(100);
  });

  test('club page has proper structure', async ({ page }) => {
    // clubs/1.html is a known club page
    const response = await page.goto(`${BASE_URL}/clubs/1.html`);
    if (response.status() === 200) {
      await page.waitForLoadState('domcontentloaded');

      const h1 = page.locator('h1');
      await expect(h1).toBeVisible();
    }
  });

  test('country page has proper structure', async ({ page }) => {
    const response = await page.goto(`${BASE_URL}/countries/ENG.html`);
    if (response.status() === 200) {
      await page.waitForLoadState('domcontentloaded');

      const h1 = page.locator('h1');
      await expect(h1).toBeVisible();
      const text = await h1.textContent();
      expect(text.toLowerCase()).toContain('england');
    }
  });
});
