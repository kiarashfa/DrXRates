import { test, expect } from '@playwright/test';
import { readFile, readdir } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';

// Site header: desktop menus and theme menu, search (desktop field + results
// panel, phone full screen), phone tab bar and sheets.

// The cookie consent bar covers the bottom of the page until it is answered. Seed an
// answer (as a returning visitor has) so taps near the bottom reach the page.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('kfa-consent', JSON.stringify({ v: 1, analytics: 'denied' })),
  );
});

let movies;
test.beforeAll(async () => {
  movies = JSON.parse(await readFile('data/generated/movies.json', 'utf8'));
});

function watchConsole(page, errors) {
  page.on('console', (msg) => msg.type() === 'error' && errors.push(`[console] ${msg.text()}`));
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
}

test('search data files stay small', async () => {
  const shards = (await readdir('dist/data/posters')).filter((f) => f.endsWith('.json'));
  expect(shards).toHaveLength(64);
  for (const f of shards) {
    const kb = gzipSync(await readFile(`dist/data/posters/${f}`)).length / 1024;
    expect(kb, `posters/${f}`).toBeLessThanOrEqual(12);
  }
  const extra = gzipSync(await readFile('dist/data/search-extra.json')).length / 1024;
  expect(extra).toBeLessThanOrEqual(10);
});

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('menus open, close with Escape and return focus', async ({ page }) => {
    const errors = [];
    watchConsole(page, errors);
    await page.goto('/collections');
    const header = page.locator('.site-header');
    await expect(page.locator('.tabbar')).toBeHidden();
    const explore = header.getByRole('button', { name: 'Explore' });
    await expect(explore).toHaveAttribute('data-current', ''); // a Collections page is under Explore
    await explore.click();
    await expect(explore).toHaveAttribute('aria-expanded', 'true');
    const menu = page.locator('#menu-explore');
    await expect(menu.getByRole('link', { name: 'Collections' })).toBeVisible();
    await expect(menu.getByRole('link', { name: 'Collections' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await page.keyboard.press('Escape');
    await expect(explore).toHaveAttribute('aria-expanded', 'false');
    await expect(menu.getByRole('link', { name: 'Collections' })).toBeHidden();
    await expect(explore).toBeFocused();
    // Keyboard: ArrowDown opens and focuses the first entry.
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('link', { name: 'Dr. X Net' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('link', { name: 'Frame wall' })).toBeFocused();
    // Clicking elsewhere closes it.
    await page.mouse.click(10, 400);
    await expect(explore).toHaveAttribute('aria-expanded', 'false');
    expect(errors, errors.join('\n')).toHaveLength(0);
  });

  test('theme menu switches and persists the theme', async ({ page }) => {
    await page.goto('/about');
    const header = page.locator('.site-header');
    await header.getByRole('button', { name: 'Theme' }).click();
    await header.getByRole('button', { name: 'Light' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await expect(header.getByRole('button', { name: 'Light' })).toBeHidden(); // menu closed
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await header.getByRole('button', { name: 'Theme' }).click();
    await expect(header.getByRole('button', { name: 'Light' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  test('search: Ctrl K, results, keyboard, Enter opens the film', async ({ page }) => {
    const errors = [];
    watchConsole(page, errors);
    const requests = [];
    page.on(
      'request',
      (r) => r.url().includes('/data/') && requests.push(new URL(r.url()).pathname),
    );
    await page.goto('/about');
    expect(requests).toHaveLength(0); // nothing loads until search opens

    await page.keyboard.press('Control+k');
    const field = page.locator('[data-hs-input]');
    await expect(field).toBeFocused();
    await expect(page.locator('.site-nav')).toBeHidden(); // the nav makes way for the field
    await field.fill('inception');
    const first = page.locator('#search-results [role="option"]').first();
    await expect(first).toContainText('Inception');
    await expect(page.locator('#search-results img.loaded').first()).toBeVisible(); // poster from a shard
    expect(requests.some((p) => p.startsWith('/data/posters/'))).toBe(true);
    expect(requests).not.toContain('/data/posters.json');

    await page.keyboard.press('ArrowDown');
    await expect(first).toHaveAttribute('aria-selected', 'true');
    await expect(field).toHaveAttribute('aria-activedescendant', 'sr-0');
    const inception = movies.find((m) => m.title === 'Inception' && m.year === 2010);
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(new RegExp(`/movie/${inception.slug}/?$`));
    expect(errors, errors.join('\n')).toHaveLength(0);
  });

  test('search: directors, pages, no-match message, Escape closes', async ({ page }) => {
    await page.goto('/');
    await page.locator('.site-header').getByRole('button', { name: 'Search' }).click();
    const field = page.locator('[data-hs-input]');
    await expect(field).toBeFocused();
    await expect(page.locator('#search-results')).toContainText('Jump to');
    await field.fill('kubrick');
    await expect(page.locator('#search-results [aria-label="Directors"]')).toContainText(
      'Stanley Kubrick',
    );
    await expect(
      page.locator('#search-results [aria-label="Collections and pages"]'),
    ).toContainText('Stanley Kubrick');
    await field.fill('zzqxv');
    await expect(page.locator('#search-results')).toContainText('Nothing in the archive matches');
    await page.keyboard.press('Escape');
    await expect(page.locator('.search-panel')).toBeHidden();
    await expect(page.locator('.site-nav')).toBeVisible();
    // "/" opens it too, and keeps the last query.
    await page.keyboard.press('/');
    await expect(field).toBeFocused();
    await expect(field).toHaveValue('zzqxv');
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true });

  // A fresh context without the seeded consent answer: the bar is showing.
  test('consent bar sits above the tab bar until answered', async ({ browser }, info) => {
    const context = await browser.newContext({
      viewport: { width: 375, height: 812 },
      hasTouch: true,
      storageState: { cookies: [], origins: [] },
    });
    const page = await context.newPage();
    await page.goto(new URL('/', info.project.use.baseURL).href);
    const bar = page.locator('[data-consent]');
    await expect(bar).toBeVisible();
    const tabTop = (await page.locator('.tabbar').boundingBox()).y;
    await expect
      .poll(async () => {
        const b = await bar.boundingBox();
        return b.y + b.height <= tabTop + 0.5;
      })
      .toBe(true);
    await page.locator('.tabbar').getByRole('button', { name: 'Explore' }).click();
    await expect(page.locator('.sheet[data-open]')).toBeVisible();
    await context.close();
  });

  test('one-row header, tab bar, sheets and full-screen search', async ({ page }) => {
    const errors = [];
    watchConsole(page, errors);
    await page.goto('/');
    const headerBox = await page.locator('.site-header').boundingBox();
    expect(headerBox.height).toBeLessThanOrEqual(60);
    await expect(page.locator('.site-nav')).toBeHidden();
    const tabbar = page.locator('.tabbar');
    await expect(tabbar).toBeVisible();

    // Explore opens a sheet; the backdrop closes it.
    const explore = tabbar.getByRole('button', { name: 'Explore' });
    await explore.click();
    const sheet = page.locator('#sheet-explore');
    await expect(sheet.getByRole('link', { name: /Collections/ })).toBeVisible();
    await expect(explore).toHaveAttribute('aria-expanded', 'true');
    await page.locator('.sheet-backdrop').click({ position: { x: 10, y: 10 } });
    await expect(sheet).toBeHidden();
    await expect(explore).toHaveAttribute('aria-expanded', 'false');

    // Search tab: full screen, its own field.
    await tabbar.getByRole('button', { name: 'Search' }).click();
    const field = page.locator('.sp-input');
    await expect(field).toBeFocused();
    await field.fill('her');
    await expect(page.locator('#search-results [role="option"]').first()).toBeVisible();
    await page.locator('.sp-close').click();
    await expect(page.locator('.search-panel')).toBeHidden();
    await expect(page.locator('main')).not.toHaveAttribute('inert', '');

    // The theme menu works from the phone header.
    await page.locator('.site-header').getByRole('button', { name: 'Theme' }).click();
    await page.locator('.site-header').getByRole('button', { name: 'Matrix' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'matrix');
    expect(errors, errors.join('\n')).toHaveLength(0);
  });
});
