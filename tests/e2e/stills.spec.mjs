import { test, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import path from 'node:path';

// Dr. X's still frames on movie pages: gallery (lead + Grid / 2×2), the
// viewer, the remembered view, card tags, the sitemap and the data. Frames are
// served from ../DrXMedia when that checkout exists (they live on another
// site), so these tests never depend on the network.

let movies, stills, scenic, single, without;
test.beforeAll(async () => {
  movies = JSON.parse(await readFile('data/generated/movies.json', 'utf8'));
  stills = JSON.parse(await readFile('data/generated/stills.json', 'utf8')).films;
  const byId = new Map(movies.map((m) => [m.id, m]));
  const ids = Object.keys(stills)
    .map(Number)
    .filter((id) => byId.has(id));
  scenic = byId.get(
    ids.find((id) => stills[id].scenes.length >= 2 && stills[id].frames.length >= 10),
  );
  single = byId.get(ids.find((id) => stills[id].frames.length === 1));
  without = movies.find((m) => m.myRating && !stills[m.id]) ?? movies.find((m) => !stills[m.id]);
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

test('gallery: lead, scene titles, 2×2 posts and a remembered view', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  await serveFrames(page);
  const film = stills[scenic.id];
  await page.goto(`/movie/${scenic.slug}`);

  const link = page.getByTestId('stills-link');
  await expect(link).toHaveText(`${film.frames.length} stills`);
  await link.click();
  const gallery = page.getByTestId('stills');
  await expect(gallery).toBeInViewport();
  await expect(gallery.locator('.shelf-note')).toHaveText(
    `${film.frames.length} frames chosen by Dr. X`,
  );

  // Every image box is sized before it loads.
  const sized = await gallery
    .locator('img')
    .evaluateAll((imgs) => imgs.every((i) => i.getAttribute('width') && i.getAttribute('height')));
  expect(sized).toBe(true);

  // Lead on top, then the other frames once each in the grid, with scene titles.
  await expect(gallery.locator('.still-lead a.still')).toHaveAttribute('data-frame', '1');
  await expect(gallery.locator('.stills-grid a.still')).toHaveCount(film.frames.length - 1);
  await expect(gallery.locator('.stills-grid .scene-title').first()).toBeVisible();
  const titles = await gallery.locator('.stills-grid .scene-title').allTextContents();
  expect(titles.some((t) => t.startsWith(film.scenes[0]))).toBe(true);
  await expect(gallery.locator('.stills-posts')).toBeHidden();

  // 2×2: posts, lead still on top; the choice survives a reload.
  await gallery.getByRole('button', { name: '2×2' }).click();
  await expect(gallery.locator('.stills-posts')).toBeVisible();
  await expect(gallery.locator('.stills-grid')).toBeHidden();
  await expect(gallery.locator('.still-lead')).toBeVisible();
  await expect(gallery.getByRole('button', { name: '2×2' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page.reload();
  await expect(page.getByTestId('stills')).toHaveAttribute('data-view', 'posts');
  await expect(page.getByTestId('stills').locator('.stills-posts')).toBeVisible();
  expect(errors).toEqual([]);
});

test('viewer: open, step with keys, share link, deep link, close', async ({ page }) => {
  const errors = [];
  watchConsole(page, errors);
  await serveFrames(page);
  const total = stills[scenic.id].frames.length;
  await page.goto(`/movie/${scenic.slug}`);
  const gallery = page.getByTestId('stills');
  await gallery.scrollIntoViewIfNeeded();
  await gallery.locator('.stills-grid a.still[data-frame="2"]').click();

  const viewer = page.locator('dialog.still-viewer');
  await expect(viewer).toBeVisible();
  await expect(viewer.locator('.sv-count')).toHaveText(`2 / ${total}`);
  expect(page.url()).toMatch(/#still-2$/);
  await page.keyboard.press('ArrowRight');
  await expect(viewer.locator('.sv-count')).toHaveText(`3 / ${total}`);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(viewer.locator('.sv-count')).toHaveText(`1 / ${total}`);
  await expect(viewer.locator('.sv-title i')).toHaveText('the lead frame');
  await page.keyboard.press('ArrowLeft'); // wraps to the last frame
  await expect(viewer.locator('.sv-count')).toHaveText(`${total} / ${total}`);
  // The frame box has the frame's shape before the image arrives.
  const ar = await viewer.locator('.sv-frame').evaluate((el) => el.style.getPropertyValue('--ar'));
  expect(ar).toMatch(/^\d+ \/ \d+$/);
  await page.keyboard.press('Escape');
  await expect(viewer).toBeHidden();
  await expect(page).not.toHaveURL(/#still-/);

  // A shared link opens that frame.
  await page.goto(`/movie/${scenic.slug}#still-3`);
  await expect(page.locator('dialog.still-viewer .sv-count')).toHaveText(`3 / ${total}`);
  expect(errors).toEqual([]);
});

test('one frame: lead only, no switch; films without frames: no gallery', async ({ page }) => {
  await serveFrames(page);
  await page.goto(`/movie/${single.slug}`);
  const gallery = page.getByTestId('stills');
  await expect(gallery.locator('.shelf-note')).toHaveText('the frame Dr. X chose');
  await expect(page.getByTestId('stills-link')).toHaveText('1 still');
  await expect(gallery.locator('.stills-views')).toHaveCount(0);
  await expect(gallery.locator('a.still')).toHaveCount(1);

  await page.goto(`/movie/${without.slug}`);
  await expect(page.locator('#stills')).toHaveCount(0);
  await expect(page.getByTestId('stills-link')).toHaveCount(0);
});

test('no layout shift on a stills page, also with the 2×2 view remembered (phone)', async ({
  browser,
}) => {
  const context = await browser.newContext({ viewport: { width: 412, height: 823 } });
  const page = await context.newPage();
  await serveFrames(page);
  await page.addInitScript(() => {
    localStorage.setItem('cinema.stills.view', '"posts"');
    window.__cls = 0;
    new PerformanceObserver((list) => {
      for (const e of list.getEntries()) if (!e.hadRecentInput) window.__cls += e.value;
    }).observe({ type: 'layout-shift', buffered: true });
  });
  await page.goto(`/movie/${scenic.slug}`);
  await page.waitForTimeout(500);
  await page.evaluate(() => document.getElementById('stills').scrollIntoView());
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => window.__cls)).toBeLessThan(0.05);
  await expect(page.getByTestId('stills')).toHaveAttribute('data-view', 'posts');
  await context.close();
});

test('cards tag films with stills; data and sitemap list them', async ({ page, request }) => {
  // rated.json carries the frame counts (and stays inside its gzip budget).
  const res = await request.get('/data/rated.json');
  const body = await res.body();
  expect(gzipSync(body).length / 1024).toBeLessThan(15);
  const rated = JSON.parse(body.toString());
  expect(rated.stills[scenic.id]).toBe(stills[scenic.id].frames.length);
  expect(Object.keys(rated.stills)).toHaveLength(Object.keys(stills).length);

  // A director page grid tags the film.
  const director = scenic.directors[0];
  const directors = JSON.parse(await readFile('data/generated/directors.json', 'utf8'));
  const page_ = directors.find(
    (d) => d.name === director?.name && d.films.some((f) => f.movieId === scenic.id),
  );
  if (page_) {
    await page.goto(`/director/${page_.slug}`);
    const card = page.locator(`a.movie-card[href$="/movie/${scenic.slug}"]`).first();
    await expect(card.locator('.stills-tag')).toHaveAttribute(
      'aria-label',
      `${stills[scenic.id].frames.length} stills by Dr. X`,
    );
  }

  // Image sitemap: the movie page lists its frames.
  const index = await (await request.get('/sitemap-index.xml')).text();
  const maps = [...index.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  let found = false;
  for (const m of maps) {
    const xml = await (await request.get(m)).text();
    const at = xml.indexOf(`/movie/${scenic.slug}/</loc>`);
    if (at < 0) continue;
    const entry = xml.slice(at, xml.indexOf('</url>', at));
    expect(entry.match(/<image:loc>/g)).toHaveLength(stills[scenic.id].frames.length);
    expect(entry).toContain(`/stills/${scenic.id}/001.avif`);
    found = true;
  }
  expect(found).toBe(true);
});
