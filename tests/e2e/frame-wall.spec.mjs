import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import {
  colourFamily,
  colourKey,
  filterFrames,
  justifyRows,
  gridLayout,
  rowRange,
  driftCells,
  shuffled,
  FAMILIES,
  VIEWS,
} from '../../src/lib/frame-wall.js';

// The frame wall: Gallery, Spectrum and Drift over Dr. X's frames, filters,
// the remembered view, links to the film's page (opening the frame) and the
// pure layout code. Frames are answered with a 1px image, so no test depends
// on the network.

const PIXEL = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);
async function stubFrames(page) {
  await page.route(/\/stills\/\d+\/\d{3}(-640)?\.avif$/, (route) =>
    route.fulfill({ body: PIXEL, contentType: 'image/png' }),
  );
}
function watchConsole(page, errors) {
  page.on('console', (msg) => msg.type() === 'error' && errors.push(`[console] ${msg.text()}`));
  page.on('pageerror', (err) => errors.push(`[pageerror] ${err.message}`));
}
const count = async (page) =>
  Number(
    (await page.getByTestId('wall-count').innerText()).replace(/,/g, '').match(/^(\d+) frame/)[1],
  );

test('pure layout: justified rows fill the width, windows find the right rows', () => {
  const ars = Array.from({ length: 500 }, (_, i) => 1.2 + ((i * 37) % 17) / 10);
  const { rows, height } = justifyRows(ars, 1000, 200, 6);
  for (const r of rows.slice(0, -1)) {
    const w =
      ars.slice(r.start, r.end).reduce((s, a) => s + a * r.h, 0) + 6 * (r.end - r.start - 1);
    expect(Math.abs(w - 1000)).toBeLessThan(0.01);
  }
  const last = rows.at(-1);
  expect(last.h).toBeLessThanOrEqual(200);
  expect(rows.at(-1).end).toBe(500);
  expect(height).toBeCloseTo(last.top + last.h, 5);
  const [a, b] = rowRange(rows, 3000, 4000);
  expect(rows[a].top + rows[a].h).toBeGreaterThanOrEqual(3000);
  expect(rows[a - 1].top + rows[a - 1].h).toBeLessThan(3000);
  expect(rows[b - 1].top).toBeLessThanOrEqual(4000);
  expect(b < rows.length ? rows[b].top : Infinity).toBeGreaterThan(4000);

  const g = gridLayout(1000, 1200, 150, 3);
  expect(g.cols * g.tw + 3 * (g.cols - 1)).toBeCloseTo(1200, 5);
  expect(g.rows).toBe(Math.ceil(1000 / g.cols));

  const cells = driftCells(1, 0, 0, 1000, 600);
  expect(cells.length).toBeGreaterThan(10);
  expect(new Set(cells.map((c) => c.key)).size).toBe(cells.length);
  expect(driftCells(1, 0, 0, 1000, 600).map((c) => c.key)).toEqual(cells.map((c) => c.key));
  expect(shuffled([1, 2, 3, 4, 5], 7)).toEqual(shuffled([1, 2, 3, 4, 5], 7));
});

test('pure colour: every frame lands in one family, spectrum runs red to grey', async () => {
  const stills = JSON.parse(await readFile('data/generated/stills.json', 'utf8')).films;
  const seen = new Map();
  for (const f of Object.values(stills))
    for (const fr of f.frames)
      seen.set(colourFamily(fr[3]), (seen.get(colourFamily(fr[3])) ?? 0) + 1);
  expect([...seen.keys()].every((k) => FAMILIES.some((f) => f.id === k))).toBe(true);
  expect(seen.size).toBe(FAMILIES.length);
  expect(seen.get('grey')).toBeLessThan(0.7 * [...seen.values()].reduce((a, b) => a + b, 0));
  expect(colourKey('c0392b')).toBeLessThan(colourKey('d9822b'));
  expect(colourKey('d9822b')).toBeLessThan(colourKey('3867c8'));
  expect(colourKey('3867c8')).toBeLessThan(colourKey('808080'));
  expect(colourKey('eeeeee')).toBeLessThan(colourKey('222222'));
  const films = [
    { title: 'Heat', year: 1995, genres: ['Crime'], directors: ['Michael Mann'], my: 9 },
    { title: 'Up', year: 2009, genres: ['Animation'], directors: ['Pete Docter'], my: 7 },
  ];
  const frames = [
    { f: 0, fam: 'red' },
    { f: 1, fam: 'blue' },
  ];
  expect(filterFrames(frames, films, { q: 'mann' })).toHaveLength(1);
  expect(filterFrames(frames, films, { decade: '2000' })[0].f).toBe(1);
  expect(filterFrames(frames, films, { top: true })[0].f).toBe(0);
  expect(filterFrames(frames, films, { family: 'blue', genre: 'Crime' })).toHaveLength(0);
  expect(VIEWS.map((v) => v.id)).toEqual(['gallery', 'spectrum', 'drift']);
});

test('gallery: counts, a windowed DOM, filters and a link that opens the frame', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);
  await stubFrames(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/frame-wall');
  await expect(page.getByRole('heading', { name: 'The frame wall' })).toBeVisible();
  await expect(page.getByTestId('wall-view-gallery')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wall-tile').first()).toBeVisible();
  const total = await count(page);
  expect(total).toBeGreaterThan(9000);
  // Thousands of frames, only the ones near the screen in the page.
  const drawn = await page.getByTestId('wall-tile').count();
  expect(drawn).toBeGreaterThan(5);
  expect(drawn).toBeLessThan(120);

  // Scrolling deep draws other frames, still few.
  const before = await page.getByTestId('wall-tile').first().getAttribute('aria-label');
  await page.evaluate(() => scrollTo(0, 40000));
  await expect
    .poll(async () => page.getByTestId('wall-tile').first().getAttribute('aria-label'))
    .not.toBe(before);
  expect(await page.getByTestId('wall-tile').count()).toBeLessThan(120);
  await page.evaluate(() => scrollTo(0, 0));

  // Filters narrow the count; the colour swatch and a search word agree with the data.
  await page.getByTestId('wall-colour-blue').click();
  await expect.poll(() => count(page)).toBeLessThan(total / 5);
  const blue = await count(page);
  expect(blue).toBeGreaterThan(100);
  await page.getByTestId('wall-colour-blue').click();
  await expect.poll(() => count(page)).toBe(total);
  await page.getByTestId('wall-top').click();
  await expect.poll(() => count(page)).toBeLessThan(total);
  await page.getByTestId('wall-top').click();
  await page.getByTestId('wall-search').fill('hitchcock');
  await expect.poll(() => count(page)).toBeLessThan(total / 20);
  await page.getByTestId('wall-search').fill('zzzzzzzz');
  await expect(page.getByTestId('wall-empty')).toBeVisible();
  await page.getByTestId('wall-search').fill('');
  await expect.poll(() => count(page)).toBe(total);

  // A frame opens its film's page at that frame, in the viewer.
  const tile = page.getByTestId('wall-tile').first();
  const href = await tile.getAttribute('href');
  expect(href).toMatch(/\/movie\/.+#still-\d+$/);
  await tile.click();
  await expect(page).toHaveURL(
    // The static server adds the final slash before the fragment, as GitHub Pages does.
    new RegExp(
      href
        .split('/movie/')[1]
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace('#', '/?#'),
    ),
  );
  await expect(page.locator('dialog.still-viewer[open]')).toBeVisible();
  expect(errors).toEqual([]);
});

test('spectrum: colour order, the colour bar, a remembered view', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  await stubFrames(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/frame-wall');
  await expect(page.getByTestId('wall-tile').first()).toBeVisible();
  await page.getByTestId('wall-view-spectrum').click();
  await expect(page.getByTestId('wall-view-spectrum')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.hue')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Shuffle' })).toBeDisabled();
  // The first frames are the reds; jumping to the end of the bar reaches the greys.
  const first = await page.getByTestId('wall-tile').first().getAttribute('style');
  expect(first).toMatch(/--c: ?#/);
  const box = await page.locator('.hue').boundingBox();
  await page.mouse.click(box.x + box.width - 3, box.y + box.height / 2);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(5000);
  const last = await page.getByTestId('wall-tile').nth(5).getAttribute('style');
  const lightness = (s) => {
    const n = parseInt(s.match(/--c: ?#([0-9a-f]{6})/)[1], 16);
    return ((n >> 16) + ((n >> 8) & 255) + (n & 255)) / 3;
  };
  expect(lightness(last)).toBeLessThan(90);
  await page.reload();
  await expect(page.getByTestId('wall-view-spectrum')).toHaveAttribute('aria-pressed', 'true');
  await page.goto('/frame-wall?view=drift');
  await expect(page.getByTestId('wall-stage')).toBeVisible();
  expect(errors).toEqual([]);
});

test('drift: tiles, dragging pans without opening a film, a click opens it, keys and zoom', async ({
  page,
}) => {
  const errors = [];
  watchConsole(page, errors);
  await stubFrames(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/frame-wall?view=drift');
  const stage = page.getByTestId('wall-stage');
  await expect(stage).toBeVisible();
  await expect(page.getByTestId('wall-tile').first()).toBeVisible();
  const plane = page.locator('.plane');
  const at = async () =>
    (await plane.getAttribute('style'))
      .match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/)
      .slice(1)
      .map(Number);
  const [x0, y0] = await at();
  const box = await stage.boundingBox();
  const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down();
  await page.mouse.move(mid.x - 200, mid.y - 120, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await at())[0]).toBeLessThan(x0 - 150);
  expect((await at())[1]).toBeLessThan(y0 - 80);
  await expect(page).toHaveURL(/frame-wall/); // the drag opened nothing
  await expect(page.locator('.hint')).toHaveCount(0);
  const tilesBefore = await page
    .getByTestId('wall-tile')
    .evaluateAll((t) => t.map((a) => a.getAttribute('aria-label')).join('|'));
  await stage.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Shift+ArrowDown');
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeEnabled();
  await page.keyboard.press('+'); // the middle level is the start, so one step reaches the largest
  await expect(page.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
  expect(
    await page
      .getByTestId('wall-tile')
      .evaluateAll((t) => t.map((a) => a.getAttribute('aria-label')).join('|')),
  ).not.toBe(tilesBefore);
  await page.getByRole('button', { name: 'Zoom out' }).click();
  // A plain click on a frame opens its film.
  const tile = page
    .locator('.plane a.ft')
    .filter({ has: page.locator('img') })
    .nth(4);
  const b = await tile.boundingBox();
  const inView =
    b &&
    b.x > box.x &&
    b.x + b.width < box.x + box.width &&
    b.y > box.y &&
    b.y + b.height < box.y + box.height;
  const target = inView ? tile : page.locator('.plane a.ft').first();
  await target.evaluate((a) => a.scrollIntoView?.());
  const href = await target.getAttribute('href');
  await Promise.all([page.waitForURL(/\/movie\//), target.dispatchEvent('click')]);
  expect(page.url()).toContain(
    href.split('#')[0].replace(/\/$/, '').split('/movie/')[1].split('/')[0],
  );
  expect(errors).toEqual([]);
});

test('phone: controls wrap, nothing overflows sideways, the page is in the nav and the sitemap', async ({
  page,
  request,
}) => {
  await stubFrames(page);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto('/frame-wall');
  await expect(page.getByTestId('wall-tile').first()).toBeVisible();
  for (const id of ['gallery', 'spectrum', 'drift']) {
    await page.getByTestId(`wall-view-${id}`).click();
    await expect(page.getByTestId(`wall-view-${id}`)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('wall-tile').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(
      true,
    );
  }
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page
    .getByRole('button', { name: /^Explore/ })
    .first()
    .click();
  await expect(page.getByRole('link', { name: /Frame wall/ }).first()).toBeVisible();
  const sitemap = await (await request.get('/sitemap-0.xml')).text();
  expect(sitemap).toContain('/frame-wall/');
});
