import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import {
  buildNet,
  egoFilm,
  egoPerson,
  findPath,
  searchNet,
  layoutOrbit,
  placePath,
  pathSteps,
  undelta,
  DEFAULT_LINKS,
} from '../../src/lib/net.js';

// Dr. X Net: the pure graph engine (on the real data), the browser files,
// and the /net page (centring, six degrees drawn into the network, the whole
// archive, deep links, search's people, layout shift).

const INCEPTION = 27205;
const NOLAN = 525;
const BACON = 4724;
let movies;
let net;
let g;
test.beforeAll(async () => {
  movies = JSON.parse(await readFile('data/generated/movies.json', 'utf8'));
  net = JSON.parse(await readFile('dist/data/net.json', 'utf8'));
  g = buildNet({
    films: { ...net.films, id: undelta(net.films.id) },
    people: { id: undelta(net.people.id), name: net.people.name },
    credits: net.credits,
  });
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
const nameOf = (key) =>
  key[0] === 'f'
    ? g.films.title[g.fIdx.get(Number(key.slice(1)))]
    : g.people.name[g.pIdx.get(Number(key.slice(1)))];

test('net engine: neighbourhoods, six degrees, search, layout', () => {
  const rated = movies.filter((m) => m.myRating);
  expect(g.nF).toBe(rated.length);

  // A film in the centre: its people on ring 1 (director first), connected films on ring 2.
  const e = egoFilm(g, INCEPTION);
  expect(e.focus).toBe(`f${INCEPTION}`);
  expect(e.ring1[0]).toMatchObject({ key: `p${NOLAN}`, role: 'd' });
  expect(e.ring1.length).toBeGreaterThan(12);
  expect(e.ring2.length).toBeGreaterThan(5);
  expect(e.ring2.length).toBeLessThanOrEqual(24);
  expect(e.ring2.map((m) => m.key)).not.toContain(e.focus);
  for (const [a, b] of e.edges) expect([a, b].some((k) => k[0] === 'p')).toBe(true); // films only meet people

  // A person in the centre: their films in year order (the career clock).
  const p = egoPerson(g, NOLAN);
  const years = p.ring1.map((m) => m.year);
  expect(years).toEqual([...years].sort((a, b) => a - b));
  expect(p.ring1.map((m) => m.key)).toContain(`f${INCEPTION}`);
  expect(egoPerson(g, NOLAN, { cap1: 5 }).more).toBe(p.ring1.length - 5);

  // Six degrees: Kevin Bacon to Inception through the cast (the default links).
  const path = findPath(g, `p${BACON}`, `f${INCEPTION}`, DEFAULT_LINKS);
  expect(path[0]).toEqual([`p${BACON}`, null]);
  expect(path.at(-1)[0]).toBe(`f${INCEPTION}`);
  expect(pathSteps(path)).toBeLessThanOrEqual(4);
  // Consecutive nodes really share that credit.
  for (let i = 1; i < path.length; i++) {
    const [film, person] =
      path[i - 1][0][0] === 'f' ? [path[i - 1][0], path[i][0]] : [path[i][0], path[i - 1][0]];
    const fi = g.fIdx.get(Number(film.slice(1)));
    const pj = g.pIdx.get(Number(person.slice(1)));
    expect(
      g.credits[fi].some((ids) => ids?.includes(pj)),
      `${nameOf(person)} in ${nameOf(film)}`,
    ).toBe(true);
  }
  // An end's own credits count in any role: Nolan (never billed in a cast) is reached.
  const toNolan = findPath(g, `p${BACON}`, `p${NOLAN}`, DEFAULT_LINKS);
  expect(toNolan.at(-1)[0]).toBe(`p${NOLAN}`);
  expect(toNolan.at(-1)[1]).not.toBe('a');
  expect(toNolan.slice(1, -1).every(([, r]) => r === 'a')).toBe(true);
  expect(findPath(g, `f${INCEPTION}`, `f${INCEPTION}`)).toEqual([[`f${INCEPTION}`, null]]);
  expect(findPath(g, `p${BACON}`, `f${INCEPTION}`, [])).toBeNull();
  expect(findPath(g, 'p999999999', `f${INCEPTION}`)).toBeNull();

  expect(nameOf(searchNet(g, 'nolan')[0])).toBe('Christopher Nolan');
  expect(searchNet(g, 'incep')).toContain(`f${INCEPTION}`);
  expect(searchNet(g, 'x')).toEqual([]);

  // Layout: every node inside the stage; a path's outsiders go on the outer ring.
  for (const [W, H] of [
    [1150, 713],
    [340, 520],
  ]) {
    const { pos } = layoutOrbit(e, W, H);
    expect(pos.size).toBe(1 + e.ring1.length + e.ring2.length);
    for (const [k, q] of pos) {
      expect(q.x, k).toBeGreaterThanOrEqual(0);
      expect(q.x, k).toBeLessThanOrEqual(W);
      expect(q.y, k).toBeGreaterThanOrEqual(0);
      expect(q.y, k).toBeLessThanOrEqual(H);
    }
    const placed = placePath(path, pos, W, H);
    expect(placed).toBe(
      path.filter(
        ([k]) => ![e.focus, ...e.ring1.map((m) => m.key), ...e.ring2.map((m) => m.key)].includes(k),
      ).length,
    );
    for (const [k] of path) expect(pos.has(k), k).toBe(true);
  }
});

test('net data files: sizes and alignment', async () => {
  const read = async (name) => readFile(`dist/data/${name}.json`);
  const kb = (buf) => gzipSync(buf, { level: 6 }).length / 1024;
  const [faces, archive, films, people] = await Promise.all(
    ['net-faces', 'net-archive', 'films', 'search-people'].map(read),
  );
  expect(kb(await read('net'))).toBeLessThanOrEqual(230);
  expect(kb(faces)).toBeLessThanOrEqual(250);
  expect(kb(archive)).toBeLessThanOrEqual(1250);
  expect(kb(people)).toBeLessThanOrEqual(50);
  const f = JSON.parse(faces);
  const a = JSON.parse(archive);
  expect(f.rev).toBe(net.rev);
  expect(f.profile).toHaveLength(net.people.name.length);
  expect(a.rev).toBe(JSON.parse(films).rev);
  expect(a.credits).toHaveLength(movies.length);
  for (const c of [...net.credits, ...a.credits.slice(0, 500)])
    for (const ids of c) for (const j of ids) expect(j).toBeGreaterThanOrEqual(0);
});

test.describe('desktop', () => {
  test.use({ viewport: { width: 1280, height: 900 } });

  test("opens on Dr. X's top film; clicking centres; six degrees draws into the network", async ({
    page,
  }) => {
    const errors = [];
    watchConsole(page, errors);
    await page.addInitScript(() => {
      window.__cls = 0;
      new PerformanceObserver((list) => {
        for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
      }).observe({ type: 'layout-shift', buffered: true });
    });
    const top = movies
      .filter((m) => m.myRating)
      .sort(
        (a, b) =>
          b.myRating.overall - a.myRating.overall ||
          (b.omdb?.imdbVotes ?? 0) - (a.omdb?.imdbVotes ?? 0) ||
          a.id - b.id,
      )[0];
    await page.goto('/net');
    const centre = page.getByTestId('net-centre');
    await expect(centre).toContainText(top.title); // server-rendered
    await hydrated(page);
    const stage = page.getByTestId('net-stage');
    await expect(stage.locator(`.o-node.centre[data-key="f${top.id}"]`)).toBeVisible();
    expect(await stage.locator('.o-node').count()).toBeGreaterThan(20);
    await expect(centre.getByRole('link', { name: 'Film page' })).toHaveAttribute(
      'href',
      `/movie/${top.slug}`,
    );
    await page.waitForTimeout(1200);
    expect(await page.evaluate(() => window.__cls), 'CLS on /net').toBeLessThan(0.05);

    // Hover: details fade into the box at the bottom left.
    const person = stage.locator('.o-node.person').first();
    await person.hover();
    await expect(page.locator('.net-box.on')).toContainText('Person');
    await expect(page.locator('.net-box.on')).toContainText("of Dr. X's films");

    // Click: the person comes to the centre and the address follows.
    const key = await person.getAttribute('data-key');
    await person.click();
    await expect(stage.locator(`.o-node.centre[data-key="${key}"]`)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`focus=${key}`));
    await expect(page.locator('.net-trail .back')).toBeVisible();

    // Six degrees of Kevin Bacon: a path ending at the centre, numbered films, the chain below.
    const six = page.getByTestId('net-six');
    await six.getByRole('button', { name: 'Six degrees of Kevin Bacon' }).click();
    const chain = page.getByTestId('net-chain');
    await expect(chain).toContainText('Kevin Bacon to');
    await expect(page).toHaveURL(new RegExp(`from=p${BACON}&to=${key}`));
    await expect(stage.locator('.o-node.on-path')).not.toHaveCount(0);
    await expect(stage.locator('.o-path .o-link')).not.toHaveCount(0);
    const films = await chain.locator('.step.film').count();
    await expect(stage.locator('.o-badge')).toHaveCount(films);
    await expect(chain.locator('.num').first()).toHaveText('1');

    // Re-centring keeps a path from the same start; clearing removes it.
    await page.locator('.net-trail .back').click();
    await expect(chain).toContainText(`to ${top.title}`);
    await chain.getByRole('button', { name: 'Clear the path' }).click();
    await expect(chain).toBeHidden();
    await expect(stage.locator('.o-path .o-link')).toHaveCount(0);
    expect(errors, errors.join('\n')).toHaveLength(0);
  });

  test('deep links, the whole archive and search', async ({ page }) => {
    const errors = [];
    watchConsole(page, errors);
    await page.goto(`/net?focus=p${NOLAN}`);
    await hydrated(page);
    const stage = page.getByTestId('net-stage');
    await expect(stage.locator(`.o-node.centre[data-key="p${NOLAN}"]`)).toBeVisible();
    await expect(
      page.getByTestId('net-centre').getByRole('link', { name: 'Director page' }),
    ).toHaveAttribute('href', '/director/christopher-nolan');
    await expect(stage.locator('.o-year').first()).toBeVisible(); // the career clock's decade marks

    // The graph's own search box centres a pick.
    await page.getByPlaceholder('Find a film or person').fill('incep');
    await page.keyboard.press('Enter');
    await expect(stage.locator(`.o-node.centre[data-key="f${INCEPTION}"]`)).toBeVisible();

    // Whole archive: films Dr. X hasn't rated join the neighbourhood.
    const ratedIds = new Set(movies.filter((m) => m.myRating).map((m) => `f${m.id}`));
    await page.getByRole('button', { name: 'Whole archive' }).click();
    await expect(page).toHaveURL(/u=all/);
    await expect
      .poll(
        async () =>
          (
            await stage.locator('.o-node.film').evaluateAll((els) => els.map((e) => e.dataset.key))
          ).some((k) => !ratedIds.has(k)),
        { timeout: 30_000 },
      )
      .toBe(true);

    // A film outside Dr. X's films opens the whole archive by itself.
    const unrated = movies.find((m) => !m.myRating && (m.tmdbRating?.votes ?? 0) > 20000);
    await page.goto(`/net?focus=f${unrated.id}`);
    await hydrated(page);
    await expect(stage.locator(`.o-node.centre[data-key="f${unrated.id}"]`)).toBeVisible({
      timeout: 30_000,
    });
    await expect(page.getByRole('button', { name: 'Whole archive' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(errors, errors.join('\n')).toHaveLength(0);
  });

  test('site search lists people, opening them in Dr. X Net', async ({ page }) => {
    await page.goto('/about');
    await page.locator('.site-header').getByRole('button', { name: 'Search' }).click();
    await page.keyboard.type('zimmer');
    const people = page.getByRole('group', { name: 'People' });
    await expect(people.getByRole('option').first()).toHaveAttribute('href', '/net?focus=p947');
  });
});

test.describe('phone', () => {
  test.use({ viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true });

  test('fits the screen; tapping centres', async ({ page }) => {
    const errors = [];
    watchConsole(page, errors);
    await page.goto(`/net?from=p${BACON}&to=f${INCEPTION}`);
    await hydrated(page);
    const stage = page.getByTestId('net-stage');
    await expect(stage.locator('.o-node.on-path')).not.toHaveCount(0);
    await expect(page.getByTestId('net-chain')).toContainText('Kevin Bacon to Inception');
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      375,
    );
    const node = stage.locator('.o-node.film:not(.centre)').first();
    const key = await node.getAttribute('data-key');
    await node.tap();
    await expect(stage.locator(`.o-node.centre[data-key="${key}"]`)).toBeVisible();
    expect(errors, errors.join('\n')).toHaveLength(0);
  });
});
