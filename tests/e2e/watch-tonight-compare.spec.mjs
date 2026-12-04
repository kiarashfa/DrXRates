import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { filmOfDaySchedule, FOD_MIN_SCORE } from '../../src/lib/film-of-day.js';
import { filterPool, pickFilm } from '../../src/lib/tonight.js';

// Watchlist (movie-page pill, cards, list view, backup), Tonight, Compare and
// the homepage's Film of the day.

// The cookie consent bar covers the bottom of the page until it is answered. Seed an
// answer (as a returning visitor has) so taps near the bottom reach the page.
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem('kfa-consent', JSON.stringify({ v: 1, analytics: 'denied' })),
  );
});

let movies;
let byId;
test.beforeAll(async () => {
  movies = JSON.parse(await readFile('data/generated/movies.json', 'utf8'));
  byId = new Map(movies.map((m) => [m.id, m]));
});

async function hydrated(page) {
  await page.waitForFunction(
    () => ![...document.querySelectorAll('astro-island')].some((i) => i.hasAttribute('ssr')),
  );
}

function watchConsole(page, errors) {
  page.on('console', (msg) => msg.type() === 'error' && errors.push(`[console] ${msg.text()}`));
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
}

const SICARIO = 273481;
const PRISONERS = 146233;

test('card, credit and people shards: complete and small', async () => {
  const { readdir } = await import('node:fs/promises');
  const { gzipSync } = await import('node:zlib');
  const credits = JSON.parse(await readFile('data/generated/credits.json', 'utf8'));
  const gz = async (f) => gzipSync(await readFile(f), { level: 6 }).length / 1024;
  const creditFiles = await readdir('dist/data/credits');
  const peopleFiles = await readdir('dist/data/people');
  expect(creditFiles).toHaveLength(64);
  expect(peopleFiles).toHaveLength(512);
  let films = 0;
  for (const f of creditFiles) {
    expect(await gz(`dist/data/credits/${f}`), f).toBeLessThanOrEqual(30);
    films += Object.keys(JSON.parse(await readFile(`dist/data/credits/${f}`, 'utf8')).films).length;
  }
  expect(films).toBe(Object.keys(credits.films).length);
  for (const f of peopleFiles.slice(0, 64))
    expect(await gz(`dist/data/people/${f}`), f).toBeLessThanOrEqual(12);
  const cardFiles = await readdir('dist/data/cards');
  expect(cardFiles).toHaveLength(128);
  let cards = 0;
  for (const f of cardFiles) {
    expect(await gz(`dist/data/cards/${f}`), f).toBeLessThanOrEqual(16);
    cards += JSON.parse(await readFile(`dist/data/cards/${f}`, 'utf8')).rows.length;
  }
  expect(cards).toBe(movies.length);
  // The homepage's embedded schedule stays a few KB.
  const html = await readFile('dist/index.html', 'utf8');
  const schedule = html.match(/<script type="application\/json" id="fod-data">(.*?)<\/script>/s)[1];
  expect(gzipSync(schedule).length / 1024).toBeLessThanOrEqual(10);
});

test('film of the day schedule: deterministic, no repeats within a cycle, Dr. X 7.5+', () => {
  const from = new Date('2026-10-19T08:00:00Z');
  const a = filmOfDaySchedule(movies, from, 45);
  const b = filmOfDaySchedule(movies, new Date('2026-10-01T00:00:00Z'), 60);
  expect(a).toHaveLength(45);
  expect(a[0].date).toBe('2026-10-18');
  // The same date gives the same film whichever day the schedule was built on.
  for (const d of a) {
    const same = b.find((x) => x.date === d.date);
    if (same) expect(same.id).toBe(d.id);
    expect(byId.get(d.id).myRating.overall).toBeGreaterThanOrEqual(FOD_MIN_SCORE);
    expect(d.backdrop).toBeTruthy();
  }
  expect(new Set(a.map((d) => d.id)).size).toBeGreaterThanOrEqual(44); // at most one cycle boundary in 45 days
});

test('tonight picking: filters, weighting and no repeats', () => {
  const list = movies.map((m) => ({
    id: m.id,
    my: m.myRating?.overall ?? null,
    imdb: m.omdb?.imdb ?? null,
    imdbVotes: m.omdb?.imdbVotes ?? null,
    runtime: m.runtime,
    year: m.year,
    genres: m.genres,
  }));
  const pool = filterPool(list, { source: 'drx', lengthMin: 103, lengthMax: 103, minScore: 7 });
  expect(pool.length).toBeGreaterThan(0);
  for (const m of pool) expect(m.runtime === 103 && m.my >= 7).toBe(true);
  const seen = new Set();
  for (let i = 0; i < pool.length; i++) {
    const f = pickFilm(pool, 'drx', seen);
    expect(seen.has(f.id)).toBe(false);
    seen.add(f.id);
  }
  expect(pickFilm(pool, 'drx', seen)).toBeNull();
  const archive = filterPool(list, { source: 'archive', yearMin: 1999, yearMax: 1999 });
  for (const m of archive) expect(m.imdbVotes >= 25000 && m.year === 1999).toBe(true);
});

test('watchlist: movie-page pill, page grid and list, undo, backup round trip', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);
  const film = byId.get(SICARIO);

  await page.goto(`/movie/${film.slug}`);
  await hydrated(page);
  const pill = page.getByTestId('watch-btn');
  const box = await pill.boundingBox();
  await pill.click();
  await expect(pill).toHaveAttribute('aria-pressed', 'true');
  expect((await pill.boundingBox()).width).toBeCloseTo(box.width, 0); // both labels share one box
  await expect(page.getByTestId('compare-link')).toHaveAttribute(
    'href',
    new RegExp(`/compare\\?a=${SICARIO}$`),
  );
  await page.reload();
  await hydrated(page);
  await expect(page.getByTestId('watch-btn')).toHaveAttribute('aria-pressed', 'true');

  await page.goto('/watchlist');
  await expect(page.getByTestId('watchlist-grid').getByTestId('film-card')).toHaveCount(1);
  await expect(page.getByTestId('film-card')).toContainText(film.title);
  await page.getByTestId('view-list').click();
  await expect(page.getByTestId('watchlist-list')).toContainText(film.title);
  await page.getByTestId('row-remove').click();
  await expect(page.getByTestId('watchlist-count')).toContainText('0 films');
  await page.getByTestId('watchlist-undo').getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByTestId('watchlist-count')).toContainText('1 film');
  // The list view is remembered.
  await page.reload();
  await expect(page.getByTestId('watchlist-list')).toBeVisible();

  await page.goto('/your-ratings');
  const download = page.waitForEvent('download');
  await page.getByTestId('export-btn').click();
  const file = await (await download).path();
  const backup = JSON.parse(await readFile(file, 'utf8'));
  expect(backup.watchlist[SICARIO].title).toBe(film.title);

  await page.evaluate(() => localStorage.clear());
  await page.reload();
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('import-btn').click();
  await (await chooser).setFiles(file);
  await expect(page.getByTestId('notice')).toContainText('1 watchlist film');
  await page.goto('/watchlist');
  await expect(page.getByTestId('film-card')).toHaveCount(1);
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('tonight: a pick from Dr. X by default, "Another" never repeats, exact length, shared link', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);
  await page.goto('/tonight');
  const pick = page.getByTestId('tonight-pick');
  await expect(pick).toBeVisible();
  const ids = [Number(await pick.getAttribute('data-id'))];
  for (let i = 0; i < 6; i++) {
    await page.getByTestId('tonight-another').click();
    await expect(page.getByTestId('tonight-seen')).toContainText(`${i + 2} seen`);
    ids.push(Number(await page.getByTestId('tonight-pick').getAttribute('data-id')));
  }
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of ids) expect(byId.get(id).myRating).toBeTruthy();
  expect(new URL(page.url()).searchParams.get('pick')).toBe(String(ids.at(-1)));

  // An exact length: both ends the same.
  await page.getByTestId('length-from').fill('103');
  await page.getByTestId('length-from').press('Tab');
  await page.getByTestId('length-to').fill('103');
  await page.getByTestId('length-to').press('Tab');
  await expect(page.getByTestId('length')).toContainText('Exactly 103 min');
  for (let i = 0; i < 3; i++) {
    expect(
      byId.get(Number(await page.getByTestId('tonight-pick').getAttribute('data-id'))).runtime,
    ).toBe(103);
    await page.getByTestId('tonight-another').click();
  }

  // Watchlist source, empty list.
  await page.getByTestId('src-watchlist').click();
  await expect(page.getByTestId('tonight-empty')).toBeVisible();

  // A shared link shows its film.
  await page.goto(`/tonight?pick=${PRISONERS}&src=archive`);
  await expect(page.getByTestId('tonight-pick')).toHaveAttribute('data-id', String(PRISONERS));
  await expect(page.getByTestId('src-archive')).toHaveAttribute('aria-checked', 'true');
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('compare: tape, shared people, swap, picker with suggestions', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  await page.goto(`/compare?a=${SICARIO}&b=${PRISONERS}`);
  await expect(page.getByTestId('compare-tape')).toContainText('Rotten Tomatoes');
  await expect(page.getByTestId('compare-a')).toContainText('Sicario');
  const shared = page.getByTestId('compare-shared');
  await expect(shared.getByTestId('shared-person')).not.toHaveCount(0);
  await expect(shared).toContainText('Roger Deakins');
  await expect(shared).toContainText('Denis Villeneuve');
  await expect(page.locator('svg[aria-label^="Rating breakdown"]')).toBeVisible();

  await page.getByTestId('compare-swap').click();
  await expect(page.getByTestId('compare-a')).toContainText('Prisoners');
  expect(new URL(page.url()).searchParams.get('a')).toBe(String(PRISONERS));

  // From a film page's "Compare with…": A set, B open with same-director suggestions.
  await page.goto(`/compare?a=${SICARIO}`);
  const picker = page.getByTestId('compare-picker');
  await expect(picker).toContainText('Also by Denis Villeneuve');
  await page.getByTestId('compare-search').fill('prisoners 2013');
  await page.getByTestId('compare-result').filter({ hasText: 'Prisoners' }).first().click();
  await expect(page.getByTestId('compare-b')).toContainText('Prisoners');
  expect(new URL(page.url()).searchParams.get('b')).toBe(String(PRISONERS));
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test("homepage: today's film of the day, from the embedded schedule", async ({ page }) => {
  const requests = [];
  page.on('request', (r) => requests.push(r.url()));
  await page.goto('/');
  const fod = page.getByTestId('film-of-day');
  await expect(fod).toBeVisible();
  const local = await page.evaluate(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  await expect(fod).toHaveAttribute('data-date', local);
  const href = await fod.locator('.fod-title a').getAttribute('href');
  const film = movies.find((m) => href.endsWith(`/movie/${m.slug}`));
  expect(film.myRating.overall).toBeGreaterThanOrEqual(FOD_MIN_SCORE);
  expect(requests.some((u) => u.includes('/data/') && !u.includes('home-sample'))).toBe(false);
});

test('new pages fit a phone screen in every theme', async ({ browser }) => {
  const ctx = await browser.newContext({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  const errors = [];
  watchConsole(page, errors);
  for (const theme of ['light', 'dark', 'matrix']) {
    await page.addInitScript((t) => localStorage.setItem('cinema.theme', t), theme);
    for (const url of ['/watchlist', '/tonight', `/compare?a=${SICARIO}&b=${PRISONERS}`, '/']) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `${url} (${theme}) scrolls sideways`).toBeLessThanOrEqual(0);
    }
  }
  expect(errors, errors.join('\n')).toHaveLength(0);
  await ctx.close();
});
