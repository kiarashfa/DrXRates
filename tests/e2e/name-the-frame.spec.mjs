import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import {
  makeQuestion,
  mulberry32,
  ease,
  tierFor,
  dailyPool,
  dailySchedule,
  dailyNumber,
  DAILY_FRAMES,
  encodeChallenge,
  parseChallenge,
  DEFAULT_OPTS,
  points,
  nearMiss,
  filterPool,
} from '../../src/lib/frame-game.js';

// Name the Frame: the engine (pure), then the page with every mode. Frames
// are served from ../DrXMedia when that checkout exists, and ?debug exposes
// the answer's film id on the player, so runs are scripted exactly.

let films;
test.beforeAll(async () => {
  const f = JSON.parse(await readFile('dist/data/frames.json', 'utf8'));
  let id = 0;
  films = f.id.map((d, i) => ({
    id: (id += d),
    title: f.title[i],
    year: f.year[i],
    genres: f.genreNames.filter((_, g) => f.genres[i] & (1 << g)),
    directors: f.directors[i],
    votes: f.votes[i],
    imdb: f.imdb[i],
    my: f.my[i][0],
    frames: f.frames[i],
    e: {
      votes: f.ease[i][0] / 100,
      imdb: f.ease[i][1] / 100,
      star: f.ease[i][2] / 100,
      dir: f.ease[i][3] / 100,
    },
  }));
});

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
async function serveFrames(page) {
  await page.route(/\/stills\/\d+\/\d{3}(-640)?\.avif$/, async (route) => {
    const rel = new URL(route.request().url()).pathname.match(/stills\/.+$/)[0];
    const body = await readFile(path.resolve('../DrXMedia', rel)).catch(() => null);
    await route.fulfill(
      body ? { body, contentType: 'image/avif' } : { body: PIXEL, contentType: 'image/png' },
    );
  });
}
function watchConsole(page, errors) {
  page.on('console', (msg) => msg.type() === 'error' && errors.push(`[console] ${msg.text()}`));
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
}
async function hydrated(page) {
  await page.waitForFunction(
    () => ![...document.querySelectorAll('astro-island')].some((i) => i.hasAttribute('ssr')),
  );
}
const player = (page) => page.getByTestId('frame-player');
async function waitAsk(page) {
  await expect(player(page)).toHaveAttribute('data-phase', 'ask', { timeout: 20000 });
  return Number(await player(page).getAttribute('data-answer'));
}

test('engine: seeded questions, options, clues, difficulty, daily schedule, challenge codes', () => {
  expect(films.length).toBeGreaterThan(1000);
  const pool = filterPool(films, DEFAULT_OPTS);
  const run = (seed) => {
    const r = mulberry32(seed);
    const used = new Set();
    const out = [];
    for (let round = 1; round <= 20; round++) {
      const q = makeQuestion(r, { pool, all: films, round, used });
      used.add(q.film.id);
      out.push(q);
    }
    return out;
  };
  const a = run(42);
  const b = run(42);
  expect(a.map((q) => `${q.film.id}:${q.n}:${q.options.map((o) => o.id).join(',')}`)).toEqual(
    b.map((q) => `${q.film.id}:${q.n}:${q.options.map((o) => o.id).join(',')}`),
  );
  expect(new Set(a.map((q) => q.film.id)).size).toBe(a.length);
  for (const q of a) {
    expect(q.options).toHaveLength(4);
    expect(new Set(q.options.map((o) => o.title)).size).toBe(4);
    expect(q.options.some((o) => o.id === q.film.id)).toBe(true);
    if (q.clue) {
      // A clue keeps the answer and exactly one other option.
      expect(q.clue.keep).toContain(q.film.id);
      expect(q.clue.keep).toHaveLength(2);
      expect(q.options.filter((o) => q.clue.keep.includes(o.id))).toHaveLength(2);
    }
  }
  // Rising difficulty: the first rounds are easy frames.
  for (const q of a.slice(0, 4)) expect(q.ease).toBeGreaterThanOrEqual(0.74);
  expect(tierFor(1, 'rising')).toBe(0);
  expect(tierFor(20, 'rising')).toBe(2);
  expect(tierFor(1, 'hard')).toBe(2);
  // Lead frame of the same film is always easier.
  expect(ease(films[0], 1)).toBeGreaterThan(ease(films[0], 2));

  // Find the frame: four frames from four films, the answer's among them.
  const fq = makeQuestion(mulberry32(7), {
    pool,
    all: films,
    round: 1,
    used: new Set(),
    answer: 'frames',
  });
  expect(fq.choices).toHaveLength(4);
  expect(fq.choices.find((c) => c.film.id === fq.film.id).n).toBe(fq.n);

  // Daily Reel: six frames, lead last, no film twice within a cycle.
  const dp = dailyPool(films);
  expect(dp.length).toBeGreaterThan(200);
  const sched = dailySchedule(dp, new Date('2026-11-01T12:00:00Z'), 120);
  for (const d of sched) {
    expect(d.frames).toHaveLength(DAILY_FRAMES);
    expect(d.frames.at(-1)).toBe(1);
    expect(new Set(d.frames).size).toBe(DAILY_FRAMES);
  }
  // No film twice within 60 days, also across a cycle boundary (this
  // window crosses one).
  for (let i = 0; i + 60 <= sched.length; i++)
    expect(new Set(sched.slice(i, i + 60).map((d) => d.id)).size).toBe(60);
  const far = dailySchedule(
    dp,
    new Date(
      Date.UTC(2026, 0, 1) + 86400000 * (Math.ceil(20454 / dp.length) * dp.length - 20454 - 30),
    ),
    60,
  );
  expect(new Set(far.map((d) => d.id)).size).toBe(60);
  expect(dailySchedule(dp, new Date('2026-11-01T12:00:00Z'), 5)).toEqual(sched.slice(0, 5));
  expect(dailyNumber('2026-10-22')).toBe(1);

  // Challenge codes round-trip; private pools aren't shareable.
  const opts = { ...DEFAULT_OPTS, mode: 'sprint', yearFrom: 1990, minVotes: 50000 };
  const c = parseChallenge(`#${encodeChallenge({ opts, seed: 123456, score: 14, named: 14 })}`);
  expect(c.seed).toBe(123456);
  expect(c.opts.mode).toBe('sprint');
  expect(c.opts.yearFrom).toBe(1990);
  expect(c.opts.retakes).toBe(false);
  expect(
    parseChallenge(
      `#${encodeChallenge({ opts: { ...opts, source: 'watchlist' }, seed: 1, score: 0, named: 0 })}`,
    ),
  ).toBeNull();
  expect(parseChallenge('#c1.garbage')).toBeNull();

  expect(points({ left: 10, seconds: 10, streak: 1 })).toBe(150);
  expect(points({ left: 0, seconds: 10, streak: 1, hinted: true })).toBe(25);
  const ans = films.find((f) => f.directors.length);
  const twin = films.find(
    (f) => f.id !== ans.id && f.directors.some((d) => ans.directors.includes(d)),
  );
  if (twin)
    expect(nearMiss({ ...twin, directors: twin.directors.map((name) => ({ name })) }, ans)).toBe(
      'same director',
    );
});

test('lobby: server-rendered, Play now, right and wrong answers, credits, best saved', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);
  await serveFrames(page);
  await page.goto('/name-the-frame?debug');
  await expect(page.getByRole('heading', { name: 'Name the Frame', level: 1 })).toBeVisible();
  await hydrated(page);
  await page.getByTestId('play-now').click();

  // Right answer: points.
  let ans = await waitAsk(page);
  await page.locator(`[data-testid="option"][data-film="${ans}"]`).click();
  await expect(page.getByTestId('result')).toContainText('Right');
  await expect(page.getByTestId('crown-sign')).not.toContainText('Frame 1');
  await expect(page.getByTestId('score')).not.toHaveText('0');

  // Wrong answers until the tickets run out; Enter moves on.
  for (let i = 0; i < 5; i++) {
    await page.keyboard.press('Enter');
    ans = await waitAsk(page);
    await page.locator(`[data-testid="option"]:not([data-film="${ans}"])`).first().click();
    await expect(page.getByTestId('lives')).toHaveText(`${4 - i}/5`);
  }
  await page.getByTestId('next').click();
  await expect(page.getByTestId('credits')).toBeVisible({ timeout: 15000 });
  await expect(page.getByTestId('final-score')).not.toHaveText('0');
  await expect(page.getByTestId('challenge')).toBeVisible();
  const store = await page.evaluate(() => JSON.parse(localStorage.getItem('cinema.frames.v1')));
  expect(store.best.survival).toBeGreaterThan(0);
  expect(store.missed).toHaveLength(5);
  expect(store.recent).toHaveLength(6);
  expect(errors).toEqual([]);
});

test('hints, typing (Cinephile), Find the frame, Sprint and Party', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  await serveFrames(page);
  await page.goto('/name-the-frame?debug');
  await hydrated(page);

  // Clue on a choices question leaves two boards.
  await page.getByTestId('play-now').click();
  await waitAsk(page);
  if (await page.getByTestId('hint-clue').isEnabled()) {
    await page.keyboard.press('c');
    await expect(page.locator('[data-testid="option"]:not([disabled])')).toHaveCount(2);
  }
  await page.getByRole('button', { name: 'Leave the game' }).click();

  // Cinephile: type the title and pick it.
  await page.getByTestId('mode-cinephile').click();
  await page.getByTestId('start').click();
  let ans = await waitAsk(page);
  const film = films.find((f) => f.id === ans);
  const input = page.getByTestId('title-input').locator('input');
  await input.fill(film.title.slice(0, 40));
  await page
    .getByTestId('title-input')
    .getByRole('option')
    .filter({ hasText: film.title })
    .first()
    .click();
  await expect(page.getByTestId('result')).toContainText('Right');
  await page.getByRole('button', { name: 'Leave the game' }).click();

  // Find the frame: the title is on the sign; pick its frame.
  await page.getByTestId('mode-reverse').click();
  await page.getByTestId('start').click();
  ans = await waitAsk(page);
  await expect(page.getByTestId('crown-sign')).toContainText(
    films
      .find((f) => f.id === ans)
      .title.toUpperCase()
      .slice(0, 6),
    { ignoreCase: true },
  );
  const idx = await page.evaluate(() => {
    const p = document.querySelector('[data-testid="frame-player"]');
    return [...p.querySelectorAll('.choice-btn img')].findIndex((img) =>
      img.src.includes(`/stills/${p.dataset.answer}/`),
    );
  });
  await page.keyboard.press(String(idx + 1));
  await expect(page.getByTestId('result')).toContainText('Right');
  await page.getByRole('button', { name: 'Leave the game' }).click();

  // Sprint: no tickets, a run clock, the score counts frames named.
  await page.getByTestId('mode-sprint').click();
  await page.getByTestId('start').click();
  ans = await waitAsk(page);
  await page.locator(`[data-testid="option"][data-film="${ans}"]`).click();
  await expect(page.getByTestId('score')).toHaveText('1');
  await expect(page.getByTestId('lives')).toHaveCount(0);
  await page.getByRole('button', { name: 'Leave the game' }).click();

  // Party: answers wait for a buzz.
  await page.getByTestId('mode-party').click();
  await page.getByTestId('start').click();
  ans = await waitAsk(page);
  await expect(page.locator('[data-testid="option"]').first()).toBeDisabled();
  await page.keyboard.press('p');
  await page.locator(`[data-testid="option"][data-film="${ans}"]`).click();
  await expect(page.getByTestId('result')).toContainText('Right');
  expect(errors).toEqual([]);
});

test('Daily Reel: wrong guess opens the next frame, skip, resume after reload; homepage teaser', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);
  await serveFrames(page);
  await page.goto('/');
  const teaser = page.getByTestId('frame-teaser');
  await expect(teaser).toHaveAttribute('href', /\/name-the-frame#daily$/);
  await teaser.click();
  await expect(page.getByTestId('daily')).toBeVisible({ timeout: 20000 });
  const input = page.getByTestId('daily-input').locator('input');
  await input.fill('Casablanca');
  await page.getByTestId('daily-input').getByRole('option').first().click();
  await page.getByRole('button', { name: 'Skip to the next frame' }).click();
  await expect(page.getByTestId('daily').locator('.guesses li')).toHaveCount(2);
  await page.reload();
  await expect(page.getByTestId('daily').locator('.guesses li')).toHaveCount(2, { timeout: 20000 });
  expect(errors).toEqual([]);
});

test('challenge link: banner, same frames, comparison at the end', async ({ page }) => {
  await serveFrames(page);
  const opts = { ...DEFAULT_OPTS, mode: 'survival' };
  const code = encodeChallenge({ opts, seed: 987654, score: 999999, named: 30 });
  // The first frame a seeded run shows, from the engine.
  const pool = filterPool(films, opts);
  const first = makeQuestion(mulberry32(987654), { pool, all: films, round: 1, used: new Set() });
  await page.goto(`/name-the-frame?debug#${code}`);
  await hydrated(page);
  await expect(page.getByTestId('challenge-banner')).toContainText('999,999');
  await page.getByRole('button', { name: 'Take it on' }).click();
  expect(await waitAsk(page)).toBe(first.film.id);
});
