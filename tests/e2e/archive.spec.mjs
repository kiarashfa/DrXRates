import { test, expect } from '@playwright/test';

// The archive page: the catalog on its own page, filters kept in the address,
// the nav pointing at it, and the homepage still working.

function watchConsole(page, errors) {
  page.on('console', (msg) => msg.type() === 'error' && errors.push(`[console] ${msg.text()}`));
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
}

test('archive: header, filters in the address, deep links, sticky bar', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/archive');
  await expect(page.getByRole('heading', { name: 'The archive' })).toBeVisible();
  await expect(page.getByTestId('catalog-count')).toContainText('films');
  const all = Number(
    (await page.getByTestId('catalog-count').innerText()).replace(/,/g, '').match(/\d+/)[0],
  );
  expect(all).toBeGreaterThan(20000);

  await page.getByTestId('filter-decade').selectOption('1990');
  await expect(page).toHaveURL(/decade=1990/);
  await page.getByTestId('filter-genre').selectOption('Horror');
  await expect(page).toHaveURL(/genre=Horror/);
  await expect
    .poll(async () =>
      Number(
        (await page.getByTestId('catalog-count').innerText()).replace(/,/g, '').match(/\d+/)[0],
      ),
    )
    .toBeLessThan(all / 10);
  await page.getByTestId('catalog-sort').selectOption('imdb-desc');
  await expect(page).toHaveURL(/sort=imdb-desc/);

  // A link with filters opens already filtered; a bad value is ignored.
  await page.goto('/archive?decade=2010&genre=Drama&rated=frames&sort=nonsense');
  await expect(page.getByTestId('filter-decade')).toHaveValue('2010');
  await expect(page.getByTestId('filter-genre')).toHaveValue('Drama');
  await expect(page.getByTestId('filter-rated')).toHaveValue('frames');
  await expect(page.getByTestId('catalog-sort')).toHaveValue('shuffle');
  await expect
    .poll(async () => page.getByTestId('catalog-grid').locator('.movie-card').count())
    .toBeGreaterThan(3);
  const withFrames = await page
    .getByTestId('catalog-grid')
    .locator('.movie-card')
    .evaluateAll((cards) => cards.every((c) => c.querySelector('.stills-tag')));
  expect(withFrames).toBe(true);
  await expect(page.getByTestId('wall-tile')).toHaveCount(0);

  // The toolbar stays under the header while the list scrolls.
  await page.goto('/archive');
  await expect(page.getByTestId('catalog-grid').locator('.movie-card').first()).toBeVisible();
  await page.evaluate(() => scrollTo(0, 900));
  const bar = await page
    .getByTestId('catalog-search')
    .evaluate((el) => el.getBoundingClientRect().top);
  expect(bar).toBeGreaterThan(40);
  expect(bar).toBeLessThan(140);
  expect(errors).toEqual([]);
});

test('nav, watchlist and 404 point at the archive; the homepage links to it', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const nav = page.locator('header a', { hasText: /^Archive$/ }).first();
  await expect(nav).toHaveAttribute('href', /\/archive$/);
  await nav.click();
  await expect(page).toHaveURL(/\/archive\/?$/);
  await expect(nav).toHaveAttribute('aria-current', 'page');
  await page.goto('/');
  await expect(
    page.getByTestId('hero').getByRole('link', { name: 'Browse the archive' }),
  ).toHaveAttribute('href', /\/archive$/);
  await expect(
    page.getByTestId('archive-intro').getByRole('link', { name: /Open the archive/ }),
  ).toHaveAttribute('href', /\/archive$/);
  await expect(
    page.getByTestId('archive-intro').getByRole('link', { name: "With Dr. X's frames" }),
  ).toHaveAttribute('href', /\/archive\?rated=frames$/);
  await page.goto('/watchlist');
  await expect(page.getByRole('link', { name: 'Browse the archive' })).toHaveAttribute(
    'href',
    /\/archive$/,
  );
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/archive');
  await expect(page.getByTestId('catalog-grid').locator('.movie-card').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  const sitemap = await (await page.request.get('/sitemap-0.xml')).text();
  expect(sitemap).toContain('/archive/');
});

test('about: the ten-part ring and its two cards', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/about');
  const ring = page.locator('figure.tp svg');
  await expect(ring).toBeVisible();
  await expect(ring.locator('path.wd')).toHaveCount(10);
  await expect(ring.locator('path.wd.content')).toHaveCount(5);
  await expect(ring.locator('path.wd.form')).toHaveCount(5);
  // Every criterion is named in full on the cards, with its score.
  for (const name of [
    'Uniqueness & originality',
    'Message & meaning',
    'Casting & acting',
    'Production design & costume',
  ]) {
    await expect(page.getByText(name, { exact: true })).toBeVisible();
  }
  await expect(page.locator('main .panel li')).toHaveCount(10);
  const heights = await page.$$eval('main .panel', (els) =>
    els.slice(0, 2).map((e) => e.offsetHeight),
  );
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(2);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.reload();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
    true,
  );
  await expect(page.locator('figure.tp .lbl').first()).toBeHidden(); // labels live on the cards on a phone
});
