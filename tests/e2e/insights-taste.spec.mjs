import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import {
  computeInsights,
  percentileRanker,
  median,
  pearson,
  CROWD_VOTE_FLOOR,
  MIN_FILMS,
  THIN_GROUP,
} from '../../src/lib/insights.js';
import {
  tasteMatch,
  suggestions,
  criteriaList,
  MIN_SHARED,
  MIN_CORRELATION,
  SUGGEST_FLOOR,
} from '../../src/lib/taste.js';
import { computeTotals } from '../../shared/rating-meta.mjs';

// Insights (static, build-time numbers) and Taste match (top of Your ratings).

const KEYS = [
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
];
let movies;
let credits;
let people;
test.beforeAll(async () => {
  movies = JSON.parse(await readFile('data/generated/movies.json', 'utf8'));
  credits = JSON.parse(await readFile('data/generated/credits.json', 'utf8'));
  people = JSON.parse(await readFile('data/generated/people.json', 'utf8'));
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
// Visitor scores: Dr. X's own, shifted by `by` and clamped, so overlaps are predictable.
const shifted = (m, by = 0, keys = KEYS) =>
  Object.fromEntries(
    KEYS.map((k) => [
      k,
      Math.max(0, Math.min(5, m.myRating.scores[k] + (keys.includes(k) ? by : 0))),
    ]),
  );
const store = (films, by = 0, keys = KEYS) => ({
  version: 1,
  ratings: Object.fromEntries(
    films.map((m) => [
      m.id,
      { scores: shifted(m, by, keys), title: m.title, updatedAt: '2026-10-01T00:00:00.000Z' },
    ]),
  ),
});
const seed = (page, data) =>
  page.addInitScript((d) => localStorage.setItem('cinema.visitor.v1', JSON.stringify(d)), data);

test('insights engine: statistics, crowd gaps, content vs form, crew', () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
  expect(pearson([1, 2, 3], [2, 4, 6])).toBeCloseTo(1);
  expect(pearson([1, 2, 3], [3, 2, 1])).toBeCloseTo(-1);
  const rank = percentileRanker([1, 2, 2, 2, 3]);
  expect(rank(2)).toBeCloseTo(0.5); // ties share the middle of their run
  expect(rank(1)).toBeCloseTo(0.1);

  const I = computeInsights({ movies, credits, people });
  const rated = movies.filter((m) => m.myRating);
  expect(I.n).toBe(rated.length);
  expect(I.crowd.n).toBe(
    rated.filter((m) => m.omdb?.imdb != null && m.omdb.imdbVotes >= CROWD_VOTE_FLOOR).length,
  );
  expect(I.crowd.points).toHaveLength(I.crowd.n);
  expect(I.crowd.higher).toHaveLength(6);
  expect(I.crowd.lower).toHaveLength(6);
  // Higher-than-the-crowd films really are: a bigger percentile gap than every "lower" one.
  expect(Math.min(...I.crowd.higher.map((f) => f.gap))).toBeGreaterThan(
    Math.max(...I.crowd.lower.map((f) => f.gap)),
  );
  expect(I.crowd.higher.every((f) => f.slug && f.x != null && f.imdb != null)).toBe(true);
  expect(I.cf.formAhead + I.cf.contentAhead + I.cf.even).toBe(I.n);
  expect(I.cf.cells.reduce((t, c) => t + c[2], 0)).toBe(I.n);
  expect(I.breakdown.dist.reduce((t, [, c]) => t + c, 0)).toBe(I.n);
  expect(I.breakdown.decades.reduce((t, d) => t + d.n, 0)).toBe(rated.filter((m) => m.year).length);
  expect(I.breakdown.genres.every((g) => g.n >= THIN_GROUP)).toBe(true);
  expect(I.breakdown.directors.every((d) => d.n >= MIN_FILMS)).toBe(true);
  expect(I.asl.n).toBe(movies.filter((m) => m.asl?.value).length);
  expect(I.crew.map((c) => c.role)).toEqual(['w', 'c', 'm', 'e', 'p']);
  for (const c of I.crew) {
    expect(c.rows.length, c.label).toBeGreaterThan(0);
    expect(
      c.rows.every(
        (r) => r.n >= MIN_FILMS && r.mean >= 0 && r.mean <= 5 && typeof r.name === 'string',
      ),
    ).toBe(true);
    expect(c.rows.map((r) => r.mean)).toEqual([...c.rows.map((r) => r.mean)].sort((a, b) => b - a));
  }
});

test('taste engine: thresholds, bias, lists and suggestions', () => {
  const rated = movies.filter((m) => m.myRating).slice(0, 40);
  const drx = new Map(
    rated.map((m) => [
      m.id,
      { ...m, myRating: { scores: m.myRating.scores, ...computeTotals(m.myRating.scores) } },
    ]),
  );
  const ratings = (films, by, keys) => store(films, by, keys).ratings;

  expect(tasteMatch({}, drx)).toMatchObject({ n: 0, ready: false });
  expect(tasteMatch(ratings(rated.slice(0, MIN_SHARED - 1)), drx).ready).toBe(false);
  // Films Dr. X hasn't rated never count.
  const outsider = movies.find((m) => !m.myRating);
  expect(
    tasteMatch({ ...ratings(rated.slice(0, 2)), [outsider.id]: { scores: shifted(rated[0]) } }, drx)
      .n,
  ).toBe(2);

  const few = tasteMatch(ratings(rated.slice(0, 6)), drx);
  expect(few.ready).toBe(true);
  expect(few.correlation).toBeNull();
  expect(few.meanDiff).toBe(0);
  expect(few.withinOne).toBe(6);

  const many = tasteMatch(ratings(rated.slice(0, MIN_CORRELATION)), drx);
  expect(many.correlation).toBe(1);
  // Character scored a point lower on films where there is room to drop.
  const roomy = rated.filter((m) => m.myRating.scores.character >= 1).slice(0, 12);
  const lower = tasteMatch(ratings(roomy, -1, ['character']), drx);
  expect(lower.bias.character).toBe(-1);
  expect(lower.lower).toEqual(['character']);
  expect(lower.higher).toEqual([]);
  expect(criteriaList(['character', 'message', 'design'])).toBe('Character, Message and Design');
  expect(lower.closest.length).toBe(5);
  expect(new Set([...lower.closest, ...lower.furthest].map((s) => s.film.id)).size).toBe(10);

  const all = movies
    .filter((m) => m.myRating)
    .map((m) => ({
      ...m,
      myRating: { scores: m.myRating.scores, ...computeTotals(m.myRating.scores) },
    }));
  const picks = suggestions(ratings(rated.slice(0, 5)), all, null, 6);
  expect(picks).toHaveLength(6);
  expect(
    picks.every(
      (m) => m.myRating.overall >= SUGGEST_FLOOR && !rated.slice(0, 5).some((r) => r.id === m.id),
    ),
  ).toBe(true);
  // Equal weights order by the plain sum, i.e. Dr. X's overall.
  expect(picks.map((m) => m.myRating.overall)).toEqual(
    [...picks.map((m) => m.myRating.overall)].sort((a, b) => b - a),
  );
  // A profile that only values design puts the best-designed film first.
  const designOnly = Object.fromEntries(KEYS.map((k) => [k, k === 'design' ? 5 : 0]));
  const top = suggestions({}, all, designOnly, 1)[0];
  expect(top.myRating.scores.design).toBe(5);
});

test('insights page: static, all sections, readable on phones', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  const html = await readFile('dist/insights/index.html');
  expect(gzipSync(html).length / 1024, 'insights HTML gzipped (KB)').toBeLessThan(40);
  const text = html.toString();
  expect(text).not.toContain('astro-island');
  expect(text).not.toContain(String.fromCharCode(0x2014));

  const data = [];
  page.on('request', (r) => r.url().includes('/data/') && data.push(r.url()));
  await page.goto('/insights');
  for (const id of ['crowd', 'content-form', 'breakdowns', 'asl', 'crew'])
    await expect(page.getByTestId(`insights-${id}`)).toBeVisible();
  await expect(page.getByTestId('insights-index').getByRole('link')).toHaveCount(5);
  await expect(page.getByTestId('insights-crowd').locator('svg.wide')).toBeVisible();
  await expect(page.getByTestId('insights-crowd').locator('svg.narrow')).toBeHidden();
  const I = computeInsights({ movies, credits, people });
  await expect(page.getByTestId('insights-crowd')).toContainText(
    `${I.crowd.n.toLocaleString('en')} rated films`,
  );
  const first = I.crowd.higher[0];
  await expect(
    page.getByTestId('insights-crowd').locator(`a[href="/movie/${first.slug}"]`),
  ).toBeVisible();
  await expect(page.getByTestId('insights-crew').locator('table')).toHaveCount(5);
  expect(data, 'Insights fetches no data').toEqual([]);

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByTestId('insights-crowd').locator('svg.narrow')).toBeVisible();
  await expect(page.getByTestId('insights-crowd').locator('svg.wide')).toBeHidden();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('nav: Insights under Explore, Taste match under Yours', async ({ page }) => {
  await page.goto('/your-ratings');
  const html = await page.content();
  expect(html).toContain('href="/insights"');
  expect(html).toContain('href="/your-ratings#taste-match"');
  await page.goto('/about');
  await expect(
    page.locator('main a[href="/insights"], a[href="/insights"]').first(),
  ).toBeAttached();
});

test('taste match: invitation, then figures, tabs and a full row of suggestions', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);

  // No ratings: an invitation, the meter, and suggestions to start from;
  // nothing to link, so the archive itself is never fetched.
  const data = [];
  page.on('request', (r) => r.url().includes('/data/') && data.push(new URL(r.url()).pathname));
  await page.goto('/your-ratings');
  await expect(page.getByTestId('taste-invite')).toContainText(
    `It starts at ${MIN_SHARED} shared films`,
  );
  await expect(page.getByTestId('taste-suggestions').getByTestId('film-card')).toHaveCount(6);
  await expect(page.getByTestId('empty-state')).toBeVisible();
  expect(data).not.toContain('/data/films.json');
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('taste match: two shared films ask for one more', async ({ page }) => {
  await seed(page, store(movies.filter((m) => m.myRating).slice(0, 2)));
  await page.goto('/your-ratings');
  await expect(page.getByTestId('taste-invite')).toContainText('1 more film rated by both of you');
});

test('taste match: six shared films show figures without a correlation', async ({ page }) => {
  await seed(page, store(movies.filter((m) => m.myRating).slice(0, 6)));
  await page.goto('/your-ratings');
  const figs = page.getByTestId('taste-figures');
  await expect(figs).toContainText(`correlation from ${MIN_CORRELATION} shared films (6 so far)`);
  await expect(figs).toContainText('6 of 6');
});

test('taste match: twelve shared films, bias summary, tabs and the all-films table', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);
  const films = movies.filter((m) => m.myRating && m.myRating.scores.character >= 1).slice(0, 12);
  await seed(page, store(films, -1, ['character']));
  await page.goto('/your-ratings#taste-match');
  await expect(page.getByTestId('taste-figures')).toContainText(
    'correlation of the two overall scores',
  );
  await expect(page.getByTestId('taste-summary')).toHaveText(
    'You score Character lower than Dr. X.',
  );
  await expect(page.getByTestId('taste-list').locator('.db')).toHaveCount(5);
  await page.getByRole('tab', { name: 'Furthest apart' }).click();
  await expect(page.getByTestId('taste-list').locator('.db')).toHaveCount(5);
  await page.getByTestId('taste-tab-all').click();
  await expect(page.getByTestId('taste-table').locator('tbody tr')).toHaveCount(12);
  await expect(
    page.getByTestId('taste-suggestions').getByTestId('film-card').first(),
  ).toBeVisible();
  // The ratings table still follows Taste match.
  const tm = await page.getByTestId('taste-match').boundingBox();
  const table = await page.getByTestId('ratings-table').boundingBox();
  expect(table.y).toBeGreaterThan(tm.y + tm.height);
  expect(errors, errors.join('\n')).toHaveLength(0);
});

test('taste match on a phone: pentagons stack, one row of cards, no overflow', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 375, height: 812 } });
  const page = await context.newPage();
  await seed(page, store(movies.filter((m) => m.myRating).slice(0, 8)));
  await page.goto('/your-ratings');
  await hydrated(page);
  const pents = page.getByTestId('taste-match').locator('.pents svg');
  await expect(pents).toHaveCount(2);
  const [a, b] = [await pents.nth(0).boundingBox(), await pents.nth(1).boundingBox()];
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height - 1);
  const cards = page.getByTestId('taste-suggestions').getByTestId('film-card');
  const visible = await cards.evaluateAll((els) =>
    els
      .filter((e) => e.offsetParent !== null)
      .map((e) => Math.round(e.getBoundingClientRect().top)),
  );
  expect(visible.length).toBeGreaterThanOrEqual(3);
  expect(new Set(visible).size, 'suggestions fill exactly one row').toBe(1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await page.getByTestId('taste-tab-all').click();
  await expect(page.getByTestId('taste-table')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375);
  await context.close();
});

test('your ratings with Taste match: no layout shift while it loads (phone)', async ({
  browser,
}) => {
  for (const data of [
    { version: 1, ratings: {} },
    store(movies.filter((m) => m.myRating).slice(0, 12)),
  ]) {
    const context = await browser.newContext({ viewport: { width: 412, height: 823 } });
    const page = await context.newPage();
    await page.addInitScript((d) => {
      localStorage.setItem('cinema.visitor.v1', JSON.stringify(d));
      window.__cls = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
    }, data);
    await page.goto('/your-ratings');
    await expect(page.getByTestId('taste-match')).toBeVisible();
    await page.waitForTimeout(800);
    expect(
      await page.evaluate(() => window.__cls),
      `CLS with ${Object.keys(data.ratings).length} ratings`,
    ).toBeLessThan(0.05);
    await context.close();
  }
});
