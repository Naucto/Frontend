import type { Locator, Page } from '@playwright/test';

import { editorUrl, mockEditor } from './editor-mocks';
import { expect, test } from './fixtures';
import { PLAY, serveGame } from './mocks/game';

/** Stops on the first press, saying where the game read the pointer. */
const SAYS_WHERE_PRESSED = [
  'function _update()',
  '  if input.mouse_down() then',
  '    local x, y = input.get_mouse_pos()',
  '    error("pressed at " .. tostring(x) .. " " .. tostring(y))',
  '  end',
  'end',
].join('\n');

const rectOf = async (locator: Locator): Promise<DOMRect> =>
  locator.evaluate((element) => element.getBoundingClientRect().toJSON() as DOMRect);

const screenOf = (page: Page): Locator => page.locator('nc-game-screen').first();

/** Held over a few frames: the game reads the button once a step, and a click can fall between. */
const press = async (page: Page, x: number, y: number): Promise<void> => {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.waitForTimeout(100);
  await page.mouse.up();
};

/** Fullscreens the screen from its transport, as a player does. */
const goFullscreen = async (page: Page): Promise<void> => {
  await screenOf(page).getByRole('button', { name: 'Fullscreen' }).click();
  await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);
};

/**
 * In fullscreen the picture is a whole number of pixels a game pixel, the largest that fits above
 * the transport, centred, and nothing of the transport lies over it.
 */
const expectWholeScale = async (page: Page, scale: number): Promise<void> => {
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  const canvas = screenOf(page).locator('canvas');
  await expect.poll(async () => (await rectOf(canvas)).width).toBe(320 * scale);
  const picture = await rectOf(canvas);
  expect(picture.height).toBe(180 * scale);
  expect(picture.left).toBeCloseTo((viewport.width - picture.width) / 2, 0);
  const transport = await rectOf(screenOf(page).getByRole('button', { name: 'Fullscreen' }));
  expect(transport.top).toBeGreaterThanOrEqual(picture.bottom);
  expect(transport.bottom).toBeLessThanOrEqual(viewport.height);
};

for (const { width, height, scale } of [
  { width: 1440, height: 900, scale: 4 },
  { width: 1920, height: 1080, scale: 5 },
]) {
  test.describe(`at ${String(width)}×${String(height)}`, () => {
    test.use({ viewport: { width, height } });

    test('the play page keeps the screen and its transport in the window, at 16:9', async ({
      page,
    }) => {
      await serveGame(page, 'function _update() end');
      await page.goto(PLAY);
      const box = await rectOf(screenOf(page).locator('canvas').locator('..'));
      expect(box.width / box.height).toBeCloseTo(16 / 9, 2);
      const transport = await rectOf(screenOf(page).getByRole('button', { name: 'Fullscreen' }));
      expect(transport.bottom).toBeLessThanOrEqual(height);
    });

    test('fullscreen on the play page draws the game at a whole scale, clear of the transport', async ({
      page,
    }) => {
      await serveGame(page, 'function _update() end');
      await page.goto(PLAY);
      await goFullscreen(page);
      await expectWholeScale(page, scale);
    });

    test('fullscreen in the editor draws the game at the same whole scale', async ({ page }) => {
      await mockEditor(page);
      await page.goto(editorUrl('code'));
      await goFullscreen(page);
      await expectWholeScale(page, scale);
    });
  });
}

test.describe('on a 16:10 screen of two device pixels a CSS pixel', () => {
  test.use({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });

  test('fullscreen counts the scale in device pixels: nine a game pixel, 4.5 CSS pixels', async ({
    page,
  }) => {
    await serveGame(page, 'function _update() end');
    await page.goto(PLAY);
    await goFullscreen(page);
    const canvas = screenOf(page).locator('canvas');
    await expect.poll(async () => (await rectOf(canvas)).width).toBe(1440);
    expect((await rectOf(canvas)).height).toBe(810);
  });
});

test.describe('on a window shorter than its column is wide', () => {
  test.use({ viewport: { width: 1000, height: 600 } });

  test('the play page narrows the screen until it and its transport end in the window', async ({
    page,
  }) => {
    await serveGame(page, 'function _update() end');
    await page.goto(PLAY);
    const screen = screenOf(page);
    const box = await rectOf(screen.locator('canvas').locator('..'));
    const column = await rectOf(screen);
    expect(box.width).toBeLessThan(column.width - 1);
    expect(box.left - column.left).toBeCloseTo(column.right - box.right, 0);
    expect(box.width / box.height).toBeCloseTo(16 / 9, 2);
    const transport = await rectOf(screen.getByRole('button', { name: 'Fullscreen' }));
    expect(transport.bottom).toBeLessThanOrEqual(600);
  });
});

test.describe('the pointer in fullscreen on a 16:10 screen', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('reads the pixel under it, and nothing on the bars', async ({ page }) => {
    await serveGame(page, SAYS_WHERE_PRESSED);
    await page.goto(PLAY);
    await screenOf(page).getByRole('button', { name: 'Play', exact: true }).first().click();
    await goFullscreen(page);
    await expectWholeScale(page, 4);
    const picture = await rectOf(screenOf(page).locator('canvas'));
    const alert = page.getByRole('alert');

    // On the bar left of the picture: no pixel of the game.
    await press(page, picture.left / 2, picture.top + picture.height / 2);
    await page.waitForTimeout(200);
    await expect(alert).toHaveCount(0);

    // Four page pixels a game pixel, from the picture's corner.
    await press(page, picture.left + 160 * 4 + 1, picture.top + 90 * 4 + 1);
    await expect(alert).toContainText('pressed at 160 90');
  });
});
