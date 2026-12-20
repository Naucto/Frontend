import { expect, type Page, test } from './fixtures';
import { PLAY, servePreset } from './mocks/game';
import { setGamepads } from './mocks/gamepads';

declare global {
  interface Window {
    /** Set on the page loaded first, so the test can tell a reload happened. */
    beforeDeploy?: boolean;
  }
}

/** Marks the page loaded first, then makes the next script it asks for gone, as after a deploy. */
async function deploy(page: Page): Promise<void> {
  await page.evaluate(() => {
    window.beforeDeploy = true;
  });
  let gone = true;
  await page.route(/\.js(\?.*)?$/, (route) => {
    if (!gone) {
      return route.fallback();
    }
    gone = false;
    return route.fulfill({ status: 404, body: '' });
  });
}

test('a chunk gone after a deploy reloads the page at the address the click led to', async ({
  page,
}) => {
  await page.goto('/hub');
  const footer = page.getByRole('contentinfo');
  await expect(footer).toContainText('Draw, code and play together');
  await deploy(page);

  await footer.getByRole('link', { name: 'Privacy' }).click();

  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => window.beforeDeploy)).toBeUndefined();
});

test('a chunk gone outside a navigation leaves the game running and offers a reload', async ({
  page,
}) => {
  await setGamepads(page, []);
  await servePreset(page, 'platformer');
  await page.goto(PLAY);
  const gear = page.getByRole('button', { name: 'Controls' });
  await expect(gear).toBeVisible();
  await deploy(page);

  await gear.click();

  await expect(page.getByText('A new version of Naucto is out')).toBeVisible();
  expect(await page.evaluate(() => window.beforeDeploy)).toBe(true);
  await page.getByRole('button', { name: 'Reload' }).click();
  await expect(gear).toBeVisible();
  expect(await page.evaluate(() => window.beforeDeploy)).toBeUndefined();
});
