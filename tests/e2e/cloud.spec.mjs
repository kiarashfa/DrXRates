// Cloud save with Dropbox answered by a stand-in (cloud-stub.ts, shared with the other projects):
// no test reaches a real cloud. Needs a build made with PUBLIC_GOOGLE_CLIENT_ID and
// PUBLIC_DROPBOX_APP_KEY set, because a cloud button only shows when its id is known.
import { expect, test } from '@playwright/test';
import { dropboxReturnScript, stubCloud } from './cloud-stub.ts';

const FILE = 'cinema-ledger-save.json';
const PKCE = 'cinema.cloud.pkce';
const stored = (page, key) =>
  page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null'), key);

test.describe('cloud save', () => {
  test('coming back from Dropbox connects it and uploads the save', async ({ page }) => {
    const cloud = await stubCloud(page);
    await page.addInitScript(...dropboxReturnScript({ pkceKey: PKCE }));
    await page.goto('/user/?code=code-1&state=state-1');
    await expect(page.getByText(/Saved to Dropbox|from Dropbox/).first()).toBeVisible();
    await expect(page).toHaveURL(/\/user\/$/);
    expect(cloud.tokenBodies[0]).toContain('code_verifier=verifier-1');
    expect(cloud.uploads).toHaveLength(1);
    expect(JSON.parse(cloud.uploads[0]).app).toBe('cinema-ledger');
    expect(await stored(page, 'cinema.cloud.v1')).toMatchObject({
      provider: 'dropbox',
      refresh: 'refresh-1',
      rev: cloud.files.get(FILE)?.rev,
      account: { email: 'sam@example.com' },
    });
  });

  test('an answer that does not belong to this browser connects nothing', async ({ page }) => {
    await stubCloud(page);
    await page.goto('/user/?code=code-1&state=someone-else');
    await expect(page.getByText('does not belong to this browser')).toBeVisible();
    expect(await stored(page, 'cinema.cloud.v1')).toBeNull();
  });

  test('when Dropbox needs you again the status says so', async ({ page }) => {
    const cloud = await stubCloud(page);
    await page.addInitScript(...dropboxReturnScript({ pkceKey: PKCE }));
    await page.goto('/user/?code=code-1&state=state-1');
    await expect.poll(() => cloud.uploads.length).toBe(1);
    cloud.revoked = true;
    await page.evaluate(() => {
      const s = JSON.parse(localStorage.getItem('cinema.cloud.v1'));
      localStorage.setItem(
        'cinema.cloud.v1',
        JSON.stringify({ ...s, token: { access: 'old', expires: 1 } }),
      );
      localStorage.setItem('cinema.changed', String(Date.now() + 60_000));
    });
    await page.evaluate(() => sessionStorage.clear());
    await page.goto('/user/');
    await expect
      .poll(async () => (await stored(page, 'cinema.cloud.v1'))?.problem, { timeout: 15_000 })
      .toBe('auth');
  });
});
