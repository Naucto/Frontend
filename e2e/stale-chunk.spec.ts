import { expect, test } from './fixtures';

declare global {
  interface Window {
    /** Set on the page loaded first, so the test can tell a reload happened. */
    beforeDeploy?: boolean;
  }
}

test('a chunk gone after a deploy reloads the page at the address the click led to', async ({
  page,
}) => {
  await page.goto('/hub');
  const footer = page.getByRole('contentinfo');
  await expect(footer).toContainText('Draw, code and play together');
  await page.evaluate(() => {
    window.beforeDeploy = true;
  });
  // The next script the page asks for is gone, as the old build's chunks are after a deploy.
  let gone = true;
  await page.route(/\.js(\?.*)?$/, (route) => {
    if (!gone) {
      return route.fallback();
    }
    gone = false;
    return route.fulfill({ status: 404, body: '' });
  });

  await footer.getByRole('link', { name: 'Privacy' }).click();

  await expect(page).toHaveURL(/\/privacy$/);
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  expect(await page.evaluate(() => window.beforeDeploy)).toBeUndefined();
});
