import { test, expect } from '@playwright/test';
import { readFile, readdir, writeFile, mkdtemp } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  seedOrder,
  rankPool,
  filterPool,
  drawSlots,
  bracketRounds,
  nextMatch,
  champion,
  isComplete,
  encodeShare,
  parseShare,
  decodePicks,
  agreement,
  bracketViews,
  availableSizes,
  cupProblems,
} from '../../src/lib/knockout.js';

// Knockout: the pure engine, the /knockout page (draw desk, matchup and
// bracket views, resume, share links, bracket file) and Dr. X's Cup pages.

let movies;
let cups;
test.beforeAll(async () => {
  movies = JSON.parse(await readFile('data/generated/movies.json', 'utf8'));
  const files = (await readdir('data/cups').catch(() => [])).filter((f) => f.endsWith('.json'));
  cups = await Promise.all(
    files.map(async (f) => ({
      file: f,
      cup: JSON.parse(await readFile(`data/cups/${f}`, 'utf8')),
    })),
  );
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
// Plays every remaining match with the given key (instant: reduced motion).
async function playOut(page, key = 'ArrowLeft') {
  for (let guard = 0; guard < 300; guard++) {
    if (await page.getByTestId('ko-champion').isVisible()) return;
    if (await page.getByTestId('ko-pause').isVisible()) await page.keyboard.press('Enter');
    else await page.keyboard.press(key);
  }
}

const films = (n) =>
  Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    title: `F${i + 1}`,
    imdb: 9 - (i % 50) / 10,
    imdbVotes: 1000 + i,
    tmdb: 7,
    genres: ['Drama'],
    year: 1950 + (i % 70),
    directors: [{ name: 'D' }],
  }));

test('engine: seeding, ranking ties, draws, share codes, path replays, agreement, sections', () => {
  for (const n of [8, 16, 32, 64, 128, 256]) {
    const o = seedOrder(n);
    expect([...o].sort((a, b) => a - b)).toEqual(Array.from({ length: n }, (_, i) => i + 1));
    expect(o.slice(0, 2)).toEqual([1, n]); // 1 meets the lowest seed first
    expect(o.indexOf(1) < n / 2).not.toBe(o.indexOf(2) < n / 2); // 1 and 2 in opposite halves
    for (let i = 0; i < n; i += 2) expect(o[i] + o[i + 1]).toBe(n + 1);
  }
  // Ties break on the second score, then IMDb votes, then id: always the same order.
  const tied = [
    { id: 3, my: 7, imdb: 8, imdbVotes: 10 },
    { id: 1, my: 7, imdb: 8, imdbVotes: 10 },
    { id: 2, my: 7, imdb: 8.1, imdbVotes: 1 },
    { id: 4, my: 7.5, imdb: 6 },
  ];
  expect(rankPool(tied, 'my').map((m) => m.id)).toEqual([4, 2, 1, 3]);
  expect(
    filterPool([...tied, { id: 5, imdb: 9 }], { rankBy: 'my' }).map((m) => m.id),
  ).not.toContain(5);
  expect(availableSizes(100)).toEqual([8, 16, 32, 64]);

  const pool = rankPool(films(300), 'imdb');
  for (const size of [8, 128, 256]) {
    const slots = drawSlots(pool, size, 'seeded');
    expect(slots[0]).toBe(pool[0].id);
    expect(slots[1]).toBe(pool[size - 1].id);
    const random = drawSlots(pool, size, 'random', 7);
    expect(random).toEqual(drawSlots(pool, size, 'random', 7));
    expect(new Set(random)).toEqual(new Set(slots));

    const picks = [];
    for (let m; (m = nextMatch(bracketRounds(slots, picks)));)
      picks.push(picks.length % 3 ? m.a : m.b);
    expect(picks).toHaveLength(size - 1);
    expect(isComplete(slots, picks)).toBe(true);
    expect(champion(bracketRounds(slots, picks))).toBe(picks.at(-1));

    const share = parseShare(`#${encodeShare({ slots, picks })}`);
    expect(share.slots).toEqual(slots);
    expect(decodePicks(share.slots, share.code)).toEqual(picks);
    expect(
      decodePicks(
        slots,
        encodeShare({ slots, picks: picks.slice(0, 5) })
          .split('.')
          .pop(),
      ),
    ).toEqual(picks.slice(0, 5));

    // Replaying another bracket's matchups: every pick lines up with it.
    const mine = [];
    for (let m; (m = nextMatch(bracketRounds(slots, mine, picks)));) mine.push(m.b);
    const cupCode = parseShare(encodeShare({ slots, picks: mine, cup: 'x', pairsFrom: picks }));
    expect(cupCode).toMatchObject({ kind: 'c', cup: 'x', path: true });
    expect(decodePicks(slots, cupCode.code, picks)).toEqual(mine);
    const a = agreement(bracketRounds(slots, picks), bracketRounds(slots, mine, picks));
    expect(a.both).toBe(size - 1);
    expect(agreement(bracketRounds(slots, picks), bracketRounds(slots, picks))).toEqual({
      both: size - 1,
      same: size - 1,
      champion: true,
    });
  }
  const labels = (n) => bracketViews(bracketRounds(drawSlots(pool, n), [])).map((v) => v.label);
  expect(labels(32)).toEqual(['Bracket']);
  expect(labels(64)).toEqual(['Q1', 'Q2', 'Finals']);
  expect(labels(128)).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'Finals']);
  expect(labels(256)).toEqual(['Q1', 'Q2', 'Q3', 'Q4', 'Q5', 'Q6', 'Q7', 'Q8', 'Finals']);
  expect(parseShare('#k1.1.2.3')).toBeNull(); // not a bracket size
  expect(decodePicks(drawSlots(pool, 8), '!!')).toBeNull();
});

test('cup files: valid, frozen, published as pages', async () => {
  test.skip(!cups.length, 'no cup files yet');
  for (const { file, cup } of cups) {
    expect(cupProblems(cup, file.replace(/\.json$/, '')), file).toEqual([]);
    const html = await readFile(`dist/knockout/cup/${cup.slug}/index.html`, 'utf8');
    expect(html).toContain(`Dr. X&#39;s Cup: ${cup.title}`.replace(/'/g, '&#39;'));
    expect(html).toContain('rel="canonical"');
    // The champion stays hidden until the visitor finishes.
    expect(html).toContain('Revealed when you finish');
  }
  const sitemap = await readFile('dist/sitemap-0.xml', 'utf8');
  expect(sitemap).toContain(`/knockout/cup/${cups[0].cup.slug}/`);
});

test('knockout page: build, play with keys, undo, bracket view, resume, share link', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    reducedMotion: 'reduce',
    permissions: ['clipboard-read', 'clipboard-write'],
  });
  const page = await ctx.newPage();
  const errors = [];
  watchConsole(page, errors);
  await page.goto('/knockout');
  // Ranked by IMDb by default, so only rated films with an IMDb score qualify.
  const rated = movies.filter((m) => m.myRating && m.omdb?.imdb != null).length;
  await expect(page.getByTestId('ko-pool')).toContainText(
    `${rated.toLocaleString('en-US')} films match`,
  );
  // Narrow the years, then a tiny bracket.
  await page.getByTestId('ko-year-from').fill('1990');
  await page.getByTestId('ko-year-from').press('Tab');
  await page.getByTestId('ko-size-8').click();
  await expect(page.getByTestId('ko-size-8')).toHaveAttribute('aria-checked', 'true');
  await page.getByTestId('ko-start').click();

  await expect(page.getByTestId('ko-round')).toHaveText('Quarterfinals');
  await expect(page.getByTestId('ko-match')).toHaveText('match 1 of 4');
  const left = await page.getByTestId('ko-left').locator('.fc-title').textContent();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByTestId('ko-match')).toHaveText('match 2 of 4');
  await page.keyboard.press('z');
  await expect(page.getByTestId('ko-match')).toHaveText('match 1 of 4');
  await page.getByTestId('ko-left').click();
  await expect(page.getByTestId('ko-match')).toHaveText('match 2 of 4');

  // Blind mode hides every number.
  await page.getByTestId('ko-blind').click();
  await expect(page.getByTestId('ko-pair').locator('.rating-tag, .kp-seed')).toHaveCount(0);
  await expect(page.getByTestId('ko-pair')).toContainText('Scores hidden');

  // The bracket table reads the same state.
  await page.getByTestId('ko-view-bracket').click();
  const table = page.getByTestId('bracket-table');
  await expect(table.locator('.bt-m.now').first()).toBeVisible();
  await expect(table.locator('.bt-row.w').first()).toContainText(left);
  await page.getByTestId('ko-view-match').click();

  // Resume after a reload.
  await page.reload();
  await expect(page.getByTestId('ko-match')).toHaveText('match 2 of 4');
  await playOut(page);
  await expect(page.getByTestId('ko-champion')).toContainText(left);

  // History, and the share link reopens the same bracket elsewhere.
  await page.getByTestId('ko-copy').click();
  const url = await page.evaluate(() => navigator.clipboard.readText());
  expect(url).toMatch(/\/knockout#k1\./);
  await page.getByTestId('ko-desk').click();
  await expect(page.getByTestId('ko-history')).toContainText(left);
  await expect(page.getByTestId('ko-resume')).toContainText('Finished');

  const other = await browser.newContext({ reducedMotion: 'reduce' });
  const p2 = await other.newPage();
  await p2.goto(url);
  await expect(p2.getByTestId('ko-champion')).toContainText(left);
  await other.close();

  // The bracket file has the published-cup format.
  await page.getByTestId('ko-resume').getByRole('button').click();
  await page.getByTestId('ko-export').click();
  await page.getByTestId('ko-export-title').fill('Test Cup');
  const download = page.waitForEvent('download');
  await page.getByTestId('ko-export-go').click();
  const file = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(file.slug).toBe('test-cup');
  expect(cupProblems(file, 'test-cup')).toEqual([]);
  expect(file.entrants.every((e) => e.poster)).toBe(true);
  expect(errors, errors.join('\n')).toHaveLength(0);
  await ctx.close();
});

test('knockout: thin pools, the archive source and a random 256 draw', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  watchConsole(page, errors);
  await page.goto('/knockout');
  await page.getByTestId('ko-director').fill('zzzz');
  await expect(page.getByTestId('ko-pool')).toContainText('a bracket needs at least 8');
  await expect(page.getByTestId('ko-start')).toBeDisabled();
  await page.getByTestId('ko-director').fill('');
  await page.getByTestId('ko-src-archive').click();
  await expect(page.getByTestId('ko-votes')).toHaveValue('25000');
  const floor = movies.filter((m) => m.omdb?.imdb != null && m.omdb?.imdbVotes >= 25000).length;
  await expect(page.getByTestId('ko-pool')).toContainText(
    `${floor.toLocaleString('en-US')} films match`,
  );
  await page.getByTestId('ko-size-256').click();
  await page.getByTestId('ko-random').click();
  await page.getByTestId('ko-start').click();
  await expect(page.getByTestId('ko-round')).toHaveText('Round of 256');
  await expect(page.getByTestId('ko-match')).toHaveText('match 1 of 128');
  // Posters come from the small shards as matches come up.
  await expect(page.getByTestId('ko-left').locator('img')).toBeVisible();
  await page.getByTestId('ko-view-bracket').click();
  await expect(page.getByTestId('bracket-table').getByRole('tab')).toHaveCount(9); // Q1–Q8 + Finals
  expect(errors, errors.join('\n')).toHaveLength(0);
  await ctx.close();
});

test("cup page: hidden champion, free replay, Dr. X's path, agreement", async ({ browser }) => {
  test.skip(!cups.length, 'no cup files yet');
  const { cup } = cups[0];
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  const errors = [];
  watchConsole(page, errors);
  const drxChampion = cup.entrants.find((e) => e.id === cup.picks.at(-1));

  await page.goto(`/knockout/cup/${cup.slug}`);
  await hydrated(page);
  await expect(page.getByTestId('cup-trophy')).not.toContainText(drxChampion.title);
  await page.getByTestId('cup-path').click();
  await expect(page.getByTestId('ko-match')).toHaveText(`match 1 of ${cup.size / 2}`);
  // Following Dr. X's picks exactly gives 100% agreement.
  const left = page.getByTestId('ko-left').locator('.fc-title');
  for (const id of cup.picks) {
    const winner = cup.entrants.find((e) => e.id === id).title;
    if (await page.getByTestId('ko-pause').isVisible()) await page.keyboard.press('Enter');
    await page.keyboard.press((await left.textContent()) === winner ? 'ArrowLeft' : 'ArrowRight');
  }
  await expect(page.getByTestId('cup-agreement')).toContainText(
    `You agreed on ${cup.size - 1} of ${cup.size - 1}`,
  );
  await expect(page.getByTestId('cup-trophy')).toContainText(drxChampion.title);
  await expect(page.getByTestId('bracket-table')).toBeVisible();

  // A free replay counts only the matchups both brackets played.
  await page.getByTestId('cup-again').click();
  await playOut(page, 'ArrowLeft');
  await expect(page.getByTestId('cup-agreement')).toContainText('You agreed on');
  await page.reload();
  await expect(page.getByTestId('cup-agreement')).toBeVisible();
  expect(errors, errors.join('\n')).toHaveLength(0);
  await ctx.close();
});

test('knockout pages: no layout shift, phone width in every theme, small island', async ({
  browser,
}) => {
  const ctx = await browser.newContext({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await ctx.newPage();
  const errors = [];
  watchConsole(page, errors);
  await page.addInitScript(() => {
    window.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  const urls = ['/knockout', ...(cups.length ? [`/knockout/cup/${cups[0].cup.slug}`] : [])];
  for (const theme of ['light', 'dark', 'matrix']) {
    await page.addInitScript((t) => localStorage.setItem('cinema.theme', t), theme);
    for (const url of urls) {
      await page.goto(url);
      await page.waitForLoadState('networkidle');
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow, `${url} (${theme}) scrolls sideways`).toBeLessThanOrEqual(0);
      if (url.includes('/cup/'))
        expect(await page.evaluate(() => window.__cls), `CLS on ${url}`).toBeLessThan(0.05);
    }
  }
  // Start a bracket at phone width: the table shows round tabs.
  await page.goto('/knockout');
  await page.getByTestId('ko-size-8').click();
  await page.getByTestId('ko-start').click();
  await page.getByTestId('ko-left').tap();
  await page.getByTestId('ko-view-bracket').click();
  await expect(page.locator('.bt-phone [role=tab]')).toHaveCount(3);
  expect(errors, errors.join('\n')).toHaveLength(0);
  await ctx.close();

  // The page's island entry stays within the feature budget.
  const html = await readFile('dist/knockout/index.html', 'utf8');
  const entry = html.match(/component-url="([^"]+)"/)[1];
  const kb =
    gzipSync(await readFile(path.join('dist', entry.replace(/^\//, ''))), { level: 6 }).length /
    1024;
  expect(kb, `Knockout island ${kb.toFixed(1)}KB gz`).toBeLessThanOrEqual(35);
});

test('backups carry Knockout history and cup plays', async ({ page }) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'cinema-ko-'));
  const f = path.join(dir, 'backup.json');
  const finishedAt = '2026-10-01T10:00:00.000Z';
  await writeFile(
    f,
    JSON.stringify({
      app: 'cinema-ledger',
      version: 2,
      knockout: {
        version: 1,
        current: null,
        history: [
          {
            champion: { id: 238, title: 'The Godfather', year: 1972 },
            size: 16,
            label: 'Test',
            finishedAt,
          },
        ],
        cups: {},
      },
    }),
  );
  await page.goto('/your-ratings');
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('import-btn').click();
  await (await chooser).setFiles(f);
  await expect(page.getByTestId('notice')).toContainText('1 Knockout bracket');
  const download = page.waitForEvent('download');
  await page.getByTestId('export-btn').click();
  const backup = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(backup.knockout.history[0]).toMatchObject({ finishedAt, champion: { id: 238 } });
  await page.goto('/knockout');
  await expect(page.getByTestId('ko-history')).toContainText('The Godfather');
});
