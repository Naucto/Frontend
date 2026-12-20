import { expect, test } from './fixtures';
import { PLAY, release, serveGame } from './mocks/game';
import { answer } from './mocks/session';

const EMBED = `/embed/${release.id}`;

test.describe('a game framed by another site', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/auth/refresh', answer(401, {}));
    await page.route(`**/projects/releases/${release.id}`, answer(200, release));
    await serveGame(page, 'function _update() end');
  });

  test('the game page copies the code that frames it', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(PLAY);
    await page.getByRole('button', { name: 'Copy embed code' }).click();

    const code = await page.evaluate(() => navigator.clipboard.readText());
    expect(code).toContain(`src="http://localhost:3001${EMBED}"`);
    expect(code).toContain(`title="${release.name}"`);
  });

  test('shows the game alone, with its name and a way to its page, and asks nothing', async ({
    page,
  }) => {
    await page.goto(EMBED);

    await expect(page.getByRole('heading', { level: 1, name: release.name })).toBeVisible();
    const open = page.getByRole('link', { name: 'Play on Naucto' });
    await expect(open).toHaveAttribute('href', PLAY);
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(page.locator('canvas')).toBeVisible();
    // No shell, no consent banner: the page framing it is another site's.
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByRole('region', { name: /cookies|analytics/i })).toHaveCount(0);
  });

  test('says so when the game is not there', async ({ page }) => {
    await page.route(`**/projects/releases/${release.id}`, answer(404, { statusCode: 404 }));
    await page.goto(EMBED);
    await expect(page.getByText('Nothing here')).toBeVisible();
  });
});
