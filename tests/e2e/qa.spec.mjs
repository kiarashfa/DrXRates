import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';

// Core-flow QA: homepage → filter/sort → rated movie → chart toggles →
// unrated movie → collection → director → visitor rating → export → re-import.
// Console errors on any visited page fail the run.

let ratedMovie;
let unratedMovie;
let fullSourcesMovie;
let missingSourceMovie;
let perfectTenMovie;

test.beforeAll(async () => {
  const movies = JSON.parse(await readFile('data/generated/movies.json', 'utf8'));
  ratedMovie = movies.find((m) => m.myRating && m.poster);
  unratedMovie = movies.find((m) => !m.myRating && m.poster);

  fullSourcesMovie =
    movies.find(
      (m) =>
        m.myRating &&
        m.overview &&
        m.cast.length > 0 &&
        m.tmdbRating &&
        m.omdb?.imdb != null &&
        m.omdb?.metacritic != null &&
        m.omdb?.rottenTomatoes != null,
    ) ?? movies.find((m) => m.myRating && m.overview && m.cast.length > 0 && m.tmdbRating);
  missingSourceMovie = movies.find(
    (m) => m.overview && m.cast.length > 0 && (m.omdb == null || m.omdb.metacritic == null),
  );
  perfectTenMovie = movies.find((m) => m.myRating?.overall === 10);
});

// Astro islands drop their `ssr` attribute once hydrated (wait for that)
// before interacting with island controls right after navigation.
async function hydrated(page) {
  await page.waitForFunction(
    () => ![...document.querySelectorAll('astro-island')].some((i) => i.hasAttribute('ssr')),
  );
}

// Themes live in the header's theme menu (desktop viewport).
async function setTheme(page, name) {
  const header = page.locator('.site-header');
  await header.getByRole('button', { name: 'Theme' }).click();
  await header.getByRole('button', { name }).click();
}

function watchConsole(page, errors) {
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`[console] ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
}

test('full visitor journey with zero console errors', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);

  // 1. Homepage loads with the hero and shelves, and fetches no archive data; its search leads to the archive.
  const catalogRequests = [];
  page.on('request', (r) => r.url().includes('/data/') && catalogRequests.push(r.url()));
  await page.goto('/');
  await expect(page.getByTestId('hero')).toBeVisible();
  await expect(page.locator('.shelf').first()).toBeVisible();
  await page.waitForTimeout(500);
  expect(catalogRequests.length, 'archive data fetched on the homepage').toBe(0);
  await page
    .getByTestId('archive-intro')
    .getByRole('link', { name: /Open the archive/ })
    .click();
  await expect(page).toHaveURL(/\/archive\/?$/);
  await expect(page.getByTestId('catalog-grid')).toBeVisible();
  const initialCount = await page.getByTestId('catalog-count').textContent();

  // 2. Filter + sort.
  await page.getByTestId('catalog-search').fill(ratedMovie.title.slice(0, 12));
  await expect(page.getByTestId('catalog-count')).not.toHaveText(initialCount ?? '', {
    timeout: 5000,
  });
  await page.getByTestId('filter-rated').selectOption('rated');
  await page.getByTestId('catalog-sort').selectOption('my-desc');
  await expect(page.getByTestId('catalog-grid').locator('a').first()).toBeVisible();
  await page.getByTestId('catalog-search').fill('');
  await page.getByTestId('filter-rated').selectOption('all');

  // 3. Open a fully-rated movie.
  await page.goto(`/movie/${ratedMovie.slug}`);
  await hydrated(page);
  await expect(page.getByTestId('rating-panel')).toBeVisible();
  await expect(page.getByTestId('my-overall')).toBeVisible();
  await expect(page.getByTestId('chart-ledger')).toBeVisible();

  // 4. Toggle all three chart modes.
  const toggle = page.getByTestId('chart-toggle');
  await toggle.getByRole('button', { name: 'Pentagons' }).click();
  await expect(page.getByTestId('chart-pentagons')).toBeVisible();
  await toggle.getByRole('button', { name: 'Reel' }).click();
  await expect(page.getByTestId('chart-reel')).toBeVisible();
  await toggle.getByRole('button', { name: 'Ledger' }).click();
  await expect(page.getByTestId('chart-ledger')).toBeVisible();

  // 5. Open an unrated (base-layer-only) movie; badge and invitation card.
  await page.goto(`/movie/${unratedMovie.slug}`);
  await hydrated(page);
  await expect(page.getByTestId('unrated-badge')).toBeVisible();
  await expect(page.getByTestId('invitation-card')).toBeVisible();

  // 6. Director collection page + director hall-of-fame page.
  await page.goto('/collection/alfred-hitchcock');
  await expect(page.getByTestId('collection-grid').locator('a').first()).toBeVisible();
  await page.goto('/director/alfred-hitchcock');
  await expect(page.getByRole('heading', { name: 'Alfred Hitchcock' })).toBeVisible();
  await page.getByTestId('tab-asl').click();
  await expect(page.locator('.data-table tbody tr').first()).toBeVisible();

  // 7. Rate a movie as a visitor.
  await page.goto(`/movie/${unratedMovie.slug}`);
  await hydrated(page);
  await page.getByTestId('invite-rate-btn').click();
  await page.getByTestId('slider-originality').fill('4');
  await page.getByTestId('slider-suspense').fill('3.5');
  await page.getByTestId('slider-acting').fill('4.5');
  await page.getByTestId('save-rating').click();
  await expect(page.getByTestId('visitor-pill')).toBeVisible();
  await expect(page.getByTestId('chart-ledger')).toBeVisible();

  // 8. Export ratings (capture the download).
  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('export-btn').click();
  const download = await downloadPromise;
  const exportPath = await download.path();
  expect(exportPath).toBeTruthy();

  // 9. Clear localStorage (simulates a fresh browser) and re-import.
  await page.evaluate(() => localStorage.removeItem('cinema.visitor.v1'));
  await page.reload();
  await hydrated(page);
  await expect(page.getByTestId('invitation-card')).toBeVisible();
  const fileChooserPromise = page.waitForEvent('filechooser');
  await page.getByTestId('import-btn').click();
  const chooser = await fileChooserPromise;
  await chooser.setFiles(exportPath);
  await expect(page.getByTestId('notice')).toContainText('Imported 1');
  await expect(page.getByTestId('visitor-pill')).toBeVisible();

  // 10. Your-ratings page reflects the imported rating.
  await page.goto('/your-ratings');
  await expect(page.getByTestId('ratings-table').locator('tbody tr')).toHaveCount(1);

  expect(errors, `Console errors found:\n${errors.join('\n')}`).toHaveLength(0);
});

test('round 4: perfect 10s, card heights, collection sorts, ASL tabs, favicon', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);

  // Perfect 10/10 renders as "10", never "1": scorecard badge and ledger footer.
  await page.goto(`/movie/${perfectTenMovie.slug}`);
  await hydrated(page);
  await expect(page.getByTestId('my-overall')).toContainText('10');
  await expect(page.getByTestId('chart-ledger')).toContainText('10 / 10');
  const ledgerText = await page.getByTestId('chart-ledger').textContent();
  expect(ledgerText).not.toContain('1 / 10 '); // no truncated variant
  await page.getByTestId('chart-toggle').getByRole('button', { name: 'Pentagons' }).click();
  await expect(page.getByTestId('chart-pentagons')).toContainText('10');

  // A visitor rating of straight 5s shows as 10 everywhere too.
  await page.goto(`/movie/${unratedMovie.slug}`);
  await hydrated(page);
  await page.getByTestId('rate-toggle').click();
  for (const key of [
    'originality',
    'character',
    'continuity',
    'suspense',
    'message',
    'acting',
    'cinematography',
    'sound',
    'directing',
    'design',
  ]) {
    await page.getByTestId(`slider-${key}`).fill('5');
  }
  await page.getByTestId('save-rating').click();
  await expect(page.getByTestId('visitor-pill')).toContainText('You 10');
  await expect(page.getByTestId('chart-ledger')).toContainText('10 / 10');
  await page.evaluate(() => localStorage.removeItem('cinema.visitor.v1'));

  // Card heights: About page system cards and director stat cards all equalize.
  await page.goto('/about');
  const aboutHeights = await page.$$eval('main .panel', (els) =>
    els.slice(0, 2).map((e) => e.offsetHeight),
  );
  expect(Math.max(...aboutHeights) - Math.min(...aboutHeights)).toBeLessThanOrEqual(2);
  await page.goto('/director/stanley-kubrick');
  const statHeights = await page.$$eval('[data-testid="stat-cards"] > *', (els) =>
    els.map((e) => e.offsetHeight),
  );
  expect(statHeights.length).toBeGreaterThan(3);
  expect(Math.max(...statHeights) - Math.min(...statHeights)).toBeLessThanOrEqual(2);

  // Director tabs: biography first and shown by default, then films, then ASL.
  await expect(page.getByTestId('panel-bio')).toBeVisible();
  await expect(page.getByTestId('panel-films')).toBeHidden();
  await page.getByTestId('tab-films').click();
  await expect(page.getByTestId('panel-films')).toBeVisible();
  await expect(page.getByTestId('panel-asl')).toBeHidden();
  await page.getByTestId('tab-asl').click();
  await expect(page.getByTestId('panel-asl')).toBeVisible();
  await expect(page.getByTestId('panel-films')).toBeHidden();
  await page.getByTestId('tab-films').click();
  await expect(page.getByTestId('panel-films')).toBeVisible();

  // Sorting inside a director filmography and a collection, nulls last.
  await hydrated(page);
  await page.getByTestId('grid-sort').selectOption('my-desc');
  await expect(page.getByTestId('grid-nulls-note')).toBeVisible();
  const kubrickFlags = await page.$$eval('[data-testid="collection-grid"] a', (els) =>
    els.map((e) => !!e.querySelector('.rating-tag')),
  );
  const firstUnratedK = kubrickFlags.indexOf(false);
  if (firstUnratedK !== -1) expect(kubrickFlags.slice(firstUnratedK)).not.toContain(true);
  await page.goto('/collection/alfred-hitchcock');
  await hydrated(page);
  await page.getByTestId('grid-sort').selectOption('tmdb-desc');
  await expect(page.getByTestId('grid-nulls-note')).toBeVisible();
  await expect(page.getByTestId('collection-grid').locator('a').first()).toBeVisible();

  // Favicon exists and adapts to the theme.
  const before = await page.locator('#favicon').getAttribute('href');
  expect(before).toBeTruthy();
  await setTheme(page, 'Matrix');
  const after = await page.locator('#favicon').getAttribute('href');
  expect(after).toContain('%233aff8f');
  await setTheme(page, 'Dark');
  const dark = await page.locator('#favicon').getAttribute('href');
  expect(dark).toContain('%23c9a86a');

  expect(errors, `Console errors found:\n${errors.join('\n')}`).toHaveLength(0);
});

test('round 2: layout, ratings report, matrix green, cards, shelves, sorts', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);

  // Ratings report with all sources + cast directly under synopsis in right column.
  await page.goto(`/movie/${fullSourcesMovie.slug}`);
  await hydrated(page);
  const report = page.getByTestId('ratings-report');
  await expect(report).toBeVisible();
  const expectedSources = ['src-my', 'src-tmdb'];
  if (fullSourcesMovie.omdb?.imdb != null || fullSourcesMovie.imdbId)
    expectedSources.push('src-imdb');
  if (fullSourcesMovie.omdb?.metacritic != null) expectedSources.push('src-metacritic');
  if (fullSourcesMovie.omdb?.rottenTomatoes != null) expectedSources.push('src-rt');
  for (const src of expectedSources) {
    await expect(report.getByTestId(src)).toBeVisible();
  }
  // C/F pills live only in the scorecard island (not in the report, not in the hero).
  await expect(report.locator('.pill')).toHaveCount(0);
  await expect(page.locator('.screen-hero .pill')).toHaveCount(0);
  // Source logos present (TMDB img, IMDb badge, RT tomato svg where sources exist).
  await expect(report.getByTestId('src-tmdb').locator('img')).toHaveCount(1);
  if (expectedSources.includes('src-rt')) {
    await expect(report.getByTestId('src-rt').locator('svg')).toHaveCount(1);
  }
  // Cast is centered credits style.
  await expect(page.getByTestId('cast-panel').locator('.credit-row').first()).toBeVisible();
  const castCols = await page
    .getByTestId('cast-panel')
    .locator('.credit-row')
    .first()
    .evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length);
  expect(castCols).toBe(3);
  // Reel legend sides match the dial: Content label on the right, Form on the left.
  await page.getByTestId('chart-toggle').getByRole('button', { name: 'Reel' }).click();
  const legend = await page.getByTestId('chart-reel').evaluate((el) => {
    const texts = [...el.querySelectorAll('text')];
    const content = texts.find((t) => t.textContent.includes('Content'));
    const form = texts.find((t) => t.textContent.includes('Form'));
    return { contentX: Number(content?.getAttribute('x')), formX: Number(form?.getAttribute('x')) };
  });
  expect(legend.contentX).toBeGreaterThan(legend.formX);
  // Report sits above the two-column grid.
  const reportAboveColumns = await page.evaluate(() => {
    const report = document.querySelector('[data-testid="ratings-report"]');
    const cols = document.querySelector('[data-testid="two-col"]');
    return !!(
      report &&
      cols &&
      report.compareDocumentPosition(cols) & Node.DOCUMENT_POSITION_FOLLOWING
    );
  });
  expect(reportAboveColumns).toBe(true);
  // Cast panel is framed and immediately follows the synopsis panel.
  const rightColOrder = await page.$$eval('[data-testid="right-col"] > div', (els) =>
    els.map((e) => e.dataset.testid),
  );
  expect(rightColOrder.indexOf('cast-panel')).toBe(rightColOrder.indexOf('synopsis-panel') + 1);
  await expect(page.getByTestId('cast-panel')).toHaveClass(/panel/);
  // The stills gallery renders only for films with Dr. X's frames (more in stills.spec.mjs).
  const stillsIndex = JSON.parse(await readFile('data/generated/stills.json', 'utf8'));
  await expect(page.locator('#stills')).toHaveCount(stillsIndex.films[fullSourcesMovie.id] ? 1 : 0);

  // A movie missing a source renders gracefully (row simply absent, no broken text).
  await page.goto(`/movie/${missingSourceMovie.slug}`);
  await hydrated(page);
  await expect(page.getByTestId('ratings-report')).toBeVisible();
  await expect(page.getByTestId('src-metacritic')).toHaveCount(0);
  const reportText = await page.getByTestId('ratings-report').textContent();
  expect(reportText).not.toMatch(/undefined|null|NaN/);

  // Matrix theme: green accent/surfaces, but Content/Form stay blue/red:
  // the C/F color identity is theme-independent.
  await setTheme(page, 'Matrix');
  const matrixVars = await page.evaluate(() => {
    const s = getComputedStyle(document.documentElement);
    return {
      content: s.getPropertyValue('--content-c').trim(),
      accent: s.getPropertyValue('--accent').trim(),
      form: s.getPropertyValue('--form-c').trim(),
    };
  });
  expect(matrixVars.accent).toBe('#3aff8f');
  expect(matrixVars.content).toBe('#35b5ff');
  expect(matrixVars.form).toBe('#ff4d55');
  await setTheme(page, 'Dark');

  // Collection cards all share one height.
  await page.goto('/collections');
  const heights = await page.$$eval('[data-testid="collection-cards"] .collection-card', (els) =>
    els.map((e) => e.offsetHeight),
  );
  expect(heights.length).toBeGreaterThan(2);
  expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(2);

  // Director hall-of-fame: other-source stat cards + uniform filmography tiles.
  await page.goto('/director/stanley-kubrick');
  for (const stat of ['stat-my', 'stat-asl', 'stat-tmdb', 'stat-imdb', 'stat-metacritic']) {
    await expect(page.getByTestId(stat)).toBeVisible();
  }
  const statText = await page.getByTestId('stat-metacritic').textContent();
  expect(statText).not.toMatch(/undefined|null|NaN/);
  const cardHeights = await page.$$eval('.poster-grid .movie-card', (els) =>
    els.map((e) => e.offsetHeight),
  );
  expect(cardHeights.length).toBeGreaterThan(4);
  expect(Math.max(...cardHeights) - Math.min(...cardHeights)).toBeLessThanOrEqual(2);

  // Homepage shelf pagination arrows.
  await page.goto('/');
  const shelf = page.locator('[data-shelf]').first();
  const row = shelf.locator('[data-shelf-row]');
  await expect(shelf.getByTestId('shelf-prev')).toBeDisabled();
  await shelf.getByTestId('shelf-next').click();
  await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
  await expect(shelf.getByTestId('shelf-prev')).toBeEnabled();
  await shelf.getByTestId('shelf-prev').click();
  await expect.poll(() => row.evaluate((el) => el.scrollLeft)).toBeLessThan(10);

  // Sort by rating with unrated movies in the mix: rated first, unrated grouped last.
  await page.goto('/archive');
  await page.getByTestId('catalog-search').fill('transformers');
  await page.getByTestId('catalog-sort').selectOption('my-desc');
  await expect(page.getByTestId('nulls-note')).toBeVisible();
  const cards = page.getByTestId('catalog-grid').locator('a');
  await expect(cards.first()).toBeVisible();
  await expect(cards.first().locator('.rating-tag')).toHaveCount(1);
  // Invariant: once the unrated group starts, no rated film may follow.
  const ratedFlags = await page.$$eval('[data-testid="catalog-grid"] a', (els) =>
    els.map((e) => !!e.querySelector('.rating-tag')),
  );
  const firstUnrated = ratedFlags.indexOf(false);
  if (firstUnrated !== -1) {
    expect(ratedFlags.slice(firstUnrated)).not.toContain(true);
  }
  const gridText = await page.getByTestId('catalog-grid').textContent();
  expect(gridText).not.toMatch(/undefined|NaN/);
  await page.getByTestId('catalog-sort').selectOption('my-asc');
  await expect(cards.first().locator('.rating-tag')).toHaveCount(1);
  await page.getByTestId('catalog-sort').selectOption('imdb-desc');
  await expect(page.getByTestId('nulls-note')).toBeVisible();

  expect(errors, `Console errors found:\n${errors.join('\n')}`).toHaveLength(0);
});
