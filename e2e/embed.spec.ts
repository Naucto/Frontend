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

  test('shows the game alone, with the Naucto logo leading to its page, and asks nothing', async ({
    page,
  }) => {
    await page.goto(EMBED);

    // The name is for screen readers only, unless the address asks for it.
    await expect(page.getByRole('heading', { level: 1, name: release.name })).toHaveClass(
      /sr-only/,
    );
    const open = page.locator('nc-game-screen').getByRole('link', { name: 'Play on Naucto' });
    await expect(open).toHaveAttribute('href', PLAY);
    await expect(open).toHaveAttribute('target', '_blank');
    await expect(open.locator('nc-logo')).toBeVisible();
    await expect(page.locator('canvas')).toBeVisible();
    // No shell, no consent banner: the page framing it is another site's.
    await expect(page.getByRole('navigation')).toHaveCount(0);
    await expect(page.getByRole('region', { name: /cookies|analytics/i })).toHaveCount(0);
  });

  test('waits for a press over the cover, unless the address asks it to start', async ({
    page,
  }) => {
    const cover = 'https://cdn.e2e/covers/cave-diver.png';
    await page.route(
      `**/projects/releases/${release.id}`,
      answer(200, { ...release, coverUrl: cover }),
    );
    const screen = page.locator('nc-game-screen');
    const play = screen.getByRole('button', { name: 'Play', exact: true });

    await page.goto(EMBED);
    await expect(play.first()).toBeVisible();
    await expect(screen.locator('img')).toHaveAttribute('src', cover);

    await page.goto(`${EMBED}?autoplay=1`);
    await expect(page.locator('canvas')).toBeVisible();
    await expect(play).toHaveCount(0);
    await expect(screen.locator('img')).toHaveCount(0);
  });

  test('shows the name over the picture only when the address asks for it', async ({ page }) => {
    const name = page.locator('nc-game-screen').getByText(release.name, { exact: true });
    await page.goto(EMBED);
    await expect(page.locator('canvas')).toBeVisible();
    await expect(name).toHaveCount(0);
    await page.goto(`${EMBED}?title=1`);
    await expect(name).toBeVisible();
  });

  test('hides the controls while the game runs and nobody points at it', async ({ page }) => {
    await page.goto(`${EMBED}?autoplay=1`);
    // The band that holds Restart is what fades, not the button.
    const transport = page
      .locator('nc-game-screen')
      .getByRole('button', { name: 'Restart' })
      .locator('xpath=ancestor::div[contains(@class, "bottom-0")]');
    await page.mouse.move(1, 1);
    await page.mouse.move(-1, -1);
    await expect(transport).toHaveCSS('opacity', '0');
    await page.locator('canvas').hover();
    await expect(transport).toHaveCSS('opacity', '1');
  });

  test('fades the name with the controls in fullscreen once the pointer rests', async ({
    page,
  }) => {
    await page.goto(`${EMBED}?autoplay=1&title=1`);
    const screen = page.locator('nc-game-screen');
    const name = screen.getByText(release.name, { exact: true });
    const transport = screen
      .getByRole('button', { name: 'Restart' })
      .locator('xpath=ancestor::div[1]');
    await page.locator('canvas').hover();
    await screen.getByRole('button', { name: 'Fullscreen' }).click();
    await expect(transport).toHaveCSS('opacity', '0');
    await expect(name).toHaveCSS('opacity', '0');
    await page.mouse.move(200, 200);
    await expect(transport).toHaveCSS('opacity', '1');
    await expect(name).toHaveCSS('opacity', '1');
  });

  test('says so when the game is not there', async ({ page }) => {
    await page.route(`**/projects/releases/${release.id}`, answer(404, { statusCode: 404 }));
    await page.goto(EMBED);
    await expect(page.getByText('Nothing here')).toBeVisible();
  });
});
