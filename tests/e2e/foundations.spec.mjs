import { test, expect } from '@playwright/test';
import { readFile, readdir, writeFile, mkdtemp } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { movieSlug } from '../../shared/slug.mjs';

// Shared data layer: build-time /data/*.json files, the client loader, the
// archive's sample-then-full catalog, the homepage, storage fallback and v2 backups.

let movies;
test.beforeAll(async () => {
  movies = JSON.parse(await readFile('data/generated/movies.json', 'utf8'));
});

// Islands drop their ssr attribute once hydrated; wait before clicking them.
async function hydrated(page) {
  await page.waitForFunction(
    () => ![...document.querySelectorAll('astro-island')].some((i) => i.hasAttribute('ssr')),
  );
}

function watchConsole(page, errors) {
  page.on('console', (msg) => msg.type() === 'error' && errors.push(`[console] ${msg.text()}`));
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
}

// gzip budgets (GitHub Pages serves gzip, not brotli).
const BUDGETS_KB = {
  films: 450,
  scores: 200,
  posters: 460,
  'original-titles': 100,
  rated: 15,
  'rated-films': 60,
  frames: 50,
  wall: 70,
  'home-sample': 50,
  'search-extra': 10,
  'search-people': 50,
  net: 230,
  'net-faces': 250,
  'net-archive': 1250,
};

test('data files: budgets, aligned revs, rebuildable slugs', async () => {
  const names = (await readdir('dist/data'))
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.slice(0, -5))
    .sort();
  expect(names).toEqual(Object.keys(BUDGETS_KB).sort());
  const files = {};
  for (const name of names) {
    const raw = await readFile(path.join('dist/data', `${name}.json`));
    const kb = gzipSync(raw, { level: 6 }).length / 1024;
    expect(kb, `${name}.json is ${kb.toFixed(0)}KB gzipped`).toBeLessThanOrEqual(BUDGETS_KB[name]);
    files[name] = JSON.parse(raw);
  }
  const { films, scores, posters } = files;
  expect(films.id).toHaveLength(movies.length);
  expect(scores.rev).toBe(films.rev);
  expect(posters.rev).toBe(films.rev);
  for (const col of ['tmdb', 'tmdbVotes', 'imdb', 'imdbVotes', 'rt', 'metacritic', 'runtime'])
    expect(scores[col]).toHaveLength(films.id.length);
  expect(posters.poster).toHaveLength(films.id.length);

  // Every slug the browser rebuilds matches the page that was built.
  const byId = new Map(movies.map((m) => [m.id, m]));
  films.id.forEach((id, i) =>
    expect(movieSlug(films.title[i], films.year[i], id)).toBe(byId.get(id).slug),
  );
  expect(Object.keys(files.rated.byId)).toHaveLength(movies.filter((m) => m.myRating).length);
  expect(files['home-sample'].length).toBeGreaterThan(400);
});

test('homepage: hero, pills, Play, shelves, archive intro; no archive data', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  const requests = [];
  page.on('request', (r) => r.url().includes('/data/') && requests.push(new URL(r.url()).pathname));
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/');

  // The hero is on the page before any script: title, picture, both pills, both panels.
  const hero = page.getByTestId('hero');
  await expect(hero.getByRole('heading', { level: 1 })).toHaveText('Take both pills.');
  await expect(hero.locator('img.hx-still')).toHaveAttribute('width', /\d+/);
  const red = hero.getByRole('button', { name: /red pill: form/ });
  await expect(red).toHaveAttribute('aria-expanded', 'false');
  // Hover lists the five names; a click keeps the panel open with a line on each; Escape closes it.
  await red.hover();
  await expect(hero.locator('#hx-ann-form')).toBeVisible();
  await expect(hero.locator('#hx-ann-form li')).toHaveCount(5);
  await expect(hero.locator('#hx-ann-form li i').first()).toBeHidden();
  await red.click();
  await expect(red).toHaveAttribute('aria-expanded', 'true');
  await page.mouse.move(5, 5);
  await expect(hero.locator('#hx-ann-form li i').first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(red).toHaveAttribute('aria-expanded', 'false');

  // Play, the railed shelves and Collections; the old catalog is gone and no archive data loads.
  await expect(page.getByTestId('frame-teaser')).toHaveAttribute('href', /\/name-the-frame#daily$/);
  await expect(page.locator('.shelf-rail')).toHaveCount(2);
  await expect(page.getByTestId('catalog')).toHaveCount(0);
  await page.getByTestId('archive-intro').scrollIntoViewIfNeeded();
  await page.waitForTimeout(500);
  expect(requests).toEqual([]);

  // The archive intro stays inside the page's width and its search opens /archive?q=.
  const box = await page.getByTestId('archive-intro').locator('.ai-wall').boundingBox();
  const shelfBox = await page.locator('.shelf').first().boundingBox();
  expect(box.x).toBeGreaterThanOrEqual(shelfBox.x - 1);
  expect(box.x + box.width).toBeLessThanOrEqual(shelfBox.x + shelfBox.width + 1);
  await page.getByTestId('archive-intro-search').fill('vertigo');
  await page.getByTestId('archive-intro-search').press('Enter');
  await expect(page).toHaveURL(/\/archive\/?\?q=vertigo$/);
  await expect(page.getByTestId('catalog-search')).toHaveValue('vertigo');
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('archive catalog: sample first, full archive on first interaction, no reshuffle', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);
  const requests = [];
  page.on('request', (r) => r.url().includes('/data/') && requests.push(new URL(r.url()).pathname));

  await page.goto('/archive');
  await page.getByTestId('catalog').scrollIntoViewIfNeeded();
  await expect(page.getByTestId('catalog-grid').locator('a').first()).toBeVisible();
  expect(requests).toEqual(['/data/home-sample.json']);
  await expect(page.getByTestId('catalog-count')).toHaveText(
    `${movies.length.toLocaleString('en-US')} films`,
  );

  // Pointing at the controls loads the full archive without moving the films on screen.
  const firstHrefs = () =>
    page.$$eval('[data-testid="catalog-grid"] a', (els) =>
      els.slice(0, 8).map((e) => e.getAttribute('href')),
    );
  const before = await firstHrefs();
  const fullLoaded = page.waitForResponse((r) => r.url().includes('/data/posters.json'));
  await page.getByTestId('filter-rated').hover();
  await fullLoaded;
  await page.waitForTimeout(300);
  expect(await firstHrefs()).toEqual(before);
  for (const f of ['films', 'scores', 'posters', 'rated'])
    expect(requests).toContain(`/data/${f}.json`);

  // Filters run on the full archive.
  await page.getByTestId('filter-rated').selectOption('rated');
  await expect(page.getByTestId('catalog-count')).toHaveText(
    `${movies.filter((m) => m.myRating).length.toLocaleString('en-US')} films`,
  );
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('no layout shift while the homepage and a film page load (phone)', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 412, height: 823 } });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const film = movies.find((m) => m.myRating && m.overview && m.cast.length);
  for (const url of ['/', `/movie/${film.slug}`]) {
    await page.goto(url);
    await hydrated(page);
    await page.waitForTimeout(800);
    expect(await page.evaluate(() => window.__cls), `CLS on ${url}`).toBeLessThan(0.05);
  }
  await context.close();
});

test('your ratings links films without the old catalog file', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  const rated = movies.find((m) => !m.myRating && m.poster);
  await page.addInitScript(
    ([id, title]) => {
      const scores = Object.fromEntries(
        [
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
        ].map((k) => [k, 3]),
      );
      localStorage.setItem(
        'cinema.visitor.v1',
        JSON.stringify({
          version: 1,
          ratings: { [id]: { scores, title, updatedAt: '2026-01-01T00:00:00.000Z' } },
        }),
      );
    },
    [rated.id, rated.title],
  );
  const requests = [];
  page.on('request', (r) => r.url().includes('/data/') && requests.push(new URL(r.url()).pathname));
  await page.goto('/your-ratings');
  const link = page.getByTestId('ratings-table').getByRole('link', { name: rated.title });
  await expect(link).toHaveAttribute('href', `/movie/${rated.slug}`);
  // Slugs come from films.json; Taste match adds Dr. X's films and a few poster shards.
  expect(requests.filter((r) => !r.startsWith('/data/posters/')).sort()).toEqual([
    '/data/films.json',
    '/data/rated-films.json',
    '/data/rated.json',
  ]);
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('rating still works when localStorage throws', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  await page.addInitScript(() => {
    const boom = () => {
      throw new DOMException('blocked', 'SecurityError');
    };
    Storage.prototype.getItem = boom;
    Storage.prototype.setItem = boom;
    Storage.prototype.removeItem = boom;
  });
  const movie = movies.find((m) => !m.myRating && m.poster);
  await page.goto(`/movie/${movie.slug}`);
  await hydrated(page);
  await page.getByTestId('invite-rate-btn').click();
  await page.getByTestId('slider-originality').fill('4');
  await page.getByTestId('save-rating').click();
  await expect(page.getByTestId('visitor-pill')).toBeVisible();
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('backups: v2 export, and old ratings-only files still import', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  const movie = movies.find((m) => !m.myRating && m.poster);
  const scores = Object.fromEntries(
    [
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
    ].map((k) => [k, 4]),
  );
  const dir = await mkdtemp(path.join(tmpdir(), 'cinema-backup-'));
  const v1File = path.join(dir, 'old.json');
  await writeFile(
    v1File,
    JSON.stringify({
      version: 1,
      ratings: {
        [movie.id]: { scores, title: movie.title, updatedAt: '2026-01-01T00:00:00.000Z' },
      },
    }),
  );

  await page.goto('/your-ratings');
  await expect(page.getByTestId('empty-state')).toBeVisible();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('import-btn').click();
  await (await chooser).setFiles(v1File);
  await expect(page.getByTestId('notice')).toContainText('Imported 1');
  await expect(page.getByTestId('ratings-table').locator('tbody tr')).toHaveCount(1);

  const download = page.waitForEvent('download');
  await page.getByTestId('export-btn').click();
  const file = await (await download).path();
  const backup = JSON.parse(await readFile(file, 'utf8'));
  expect(backup).toMatchObject({ app: 'cinema-ledger', version: 2 });
  expect(backup.ratings[movie.id].scores).toEqual(scores);
  expect(errors, errors.join('\n')).toHaveLength(0);
});
