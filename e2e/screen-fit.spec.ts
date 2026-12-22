import type { Locator, Page } from '@playwright/test';

import { pictureRect } from '../packages/engine/src/input/picture';
import { editorUrl, mockEditor } from './editor-mocks';
import { expect, test } from './fixtures';
import { PLAY, serveGame, servePreset } from './mocks/game';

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

/** The band that holds the transport's buttons: what fades, not the buttons. */
const transportOf = (page: Page): Locator =>
  screenOf(page).getByRole('button', { name: 'Restart' }).locator('xpath=ancestor::div[1]');

/** Where the picture is drawn: the canvas shows it under `object-fit: contain`. */
const pictureOf = async (page: Page): Promise<ReturnType<typeof pictureRect>> => {
  const canvas = screenOf(page).locator('canvas');
  await expect(canvas).toHaveCSS('object-fit', 'contain');
  return pictureRect(await rectOf(canvas), 320, 180);
};

/**
 * In fullscreen the picture is `width`×`height`, centred, drawn with no smoothing, and the
 * transport lies at the foot of the screen, over whatever is there.
 */
const expectFills = async (page: Page, width: number, height: number): Promise<void> => {
  const viewport = page.viewportSize() ?? { width: 0, height: 0 };
  await expect.poll(async () => (await pictureOf(page)).width).toBeCloseTo(width, 1);
  const picture = await pictureOf(page);
  expect(picture.height).toBeCloseTo(height, 1);
  expect(picture.left).toBeCloseTo((viewport.width - width) / 2, 1);
  expect(picture.top).toBeCloseTo((viewport.height - height) / 2, 1);
  await expect(screenOf(page).locator('canvas')).toHaveCSS('image-rendering', 'pixelated');
  const transport = await rectOf(transportOf(page));
  expect([transport.left, transport.right, transport.bottom]).toEqual([
    0,
    viewport.width,
    viewport.height,
  ]);
};

for (const { width, height, picture } of [
  { width: 1440, height: 900, picture: [1440, 810] },
  { width: 1920, height: 1080, picture: [1920, 1080] },
  // No whole scale reaches an edge here: 4.27 pixels a game pixel.
  { width: 1366, height: 768, picture: [1365.33, 768] },
] as const) {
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

    test('fullscreen on the play page draws the game as large as the display lets it be', async ({
      page,
    }) => {
      await serveGame(page, 'function _update() end');
      await page.goto(PLAY);
      await goFullscreen(page);
      await expectFills(page, ...picture);
    });

    test('fullscreen in the editor draws the game at the same size', async ({ page }) => {
      await mockEditor(page);
      await page.goto(editorUrl('code'));
      await goFullscreen(page);
      await expectFills(page, ...picture);
    });
  });
}

for (const { name, viewport, deviceScaleFactor, picture } of [
  {
    name: 'a 16:10 display of two device pixels a CSS pixel',
    viewport: { width: 1440, height: 900 },
    deviceScaleFactor: 2,
    picture: [1440, 810],
  },
  {
    name: 'a 1920×1080 display scaled to 125 %',
    viewport: { width: 1536, height: 864 },
    deviceScaleFactor: 1.25,
    picture: [1536, 864],
  },
] as const) {
  test.describe(`on ${name}`, () => {
    test.use({ viewport, deviceScaleFactor });

    test('fullscreen leaves no border on every side', async ({ page }) => {
      await serveGame(page, 'function _update() end');
      await page.goto(PLAY);
      await goFullscreen(page);
      await expectFills(page, ...picture);
    });
  });
}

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

test.describe('the pointer in fullscreen', () => {
  test.describe('on a 16:10 screen', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test('reads the pixel under it, and nothing on the bars', async ({ page }) => {
      await serveGame(page, SAYS_WHERE_PRESSED);
      await page.goto(PLAY);
      await expect(screenOf(page).getByRole('button', { name: 'Pause' })).toBeVisible();
      await goFullscreen(page);
      await expectFills(page, 1440, 810);
      const alert = page.getByRole('alert');

      // On the bar above the picture: no pixel of the game.
      await press(page, 720, 20);
      await page.waitForTimeout(200);
      await expect(alert).toHaveCount(0);

      // 4.5 page pixels a game pixel, from the picture's corner, 45 down.
      await press(page, 160 * 4.5 + 1, 45 + 90 * 4.5 + 1);
      await expect(alert).toContainText('pressed at 160 90');
    });
  });

  test.describe('on a 16:9 screen', () => {
    test.use({ viewport: { width: 1920, height: 1080 } });

    test('reaches the last row of the game between the controls of the transport', async ({
      page,
    }) => {
      await serveGame(page, SAYS_WHERE_PRESSED);
      await page.goto(PLAY);
      await expect(screenOf(page).getByRole('button', { name: 'Pause' })).toBeVisible();
      await goFullscreen(page);
      await expectFills(page, 1920, 1080);

      // Six page pixels a game pixel, on the last row, with the transport in sight.
      await page.mouse.move(961, 540);
      await expect(transportOf(page)).toHaveCSS('opacity', '1');
      await press(page, 961, 1079);
      await expect(page.getByRole('alert')).toContainText('pressed at 160 179');
    });
  });
});

test.describe('the transport in fullscreen', () => {
  test.beforeEach(async ({ page }) => {
    await serveGame(page, 'function _update() end');
    await page.goto(PLAY);
    await expect(screenOf(page).getByRole('button', { name: 'Pause' })).toBeVisible();
    await goFullscreen(page);
  });

  test('fades once the pointer rests, and comes back when it moves', async ({ page }) => {
    const transport = transportOf(page);
    await page.mouse.move(400, 300);
    await expect(transport).toHaveCSS('opacity', '1');
    await expect(transport).toHaveCSS('opacity', '0');
    await page.mouse.move(410, 300);
    await expect(transport).toHaveCSS('opacity', '1');

    // Paused, it stays however long the pointer rests.
    await screenOf(page).getByRole('button', { name: 'Pause' }).click();
    await page.waitForTimeout(3500);
    await expect(transport).toHaveCSS('opacity', '1');
  });

  test('is shown by a finger where it was, which presses none of its controls', async ({
    page,
  }) => {
    const pause = screenOf(page).getByRole('button', { name: 'Pause' });
    const { left, top, width, height } = await rectOf(pause);
    const at = { x: left + width / 2, y: top + height / 2 };
    // Playwright's own touch comes with a device that has no hover, where the transport never goes.
    const devtools = await page.context().newCDPSession(page);
    const tap = async (): Promise<void> => {
      await devtools.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] });
      await page.waitForTimeout(100);
      await devtools.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    await expect(transportOf(page)).toHaveCSS('opacity', '0');
    await tap();
    await expect(transportOf(page)).toHaveCSS('opacity', '1');
    await expect(pause).toBeVisible();
    await tap();
    await expect(pause).toHaveCount(0);
  });

  test('is reached from the keyboard while out of sight, and shows for it', async ({ page }) => {
    const transport = transportOf(page);
    const last = screenOf(page).getByRole('button', { name: 'Fullscreen' });
    await expect(screenOf(page).locator('canvas')).toBeFocused();
    await expect(transport).toHaveCSS('opacity', '0');

    // Tab is the running game's own key: Shift+Tab is what leaves the canvas. It wraps round
    // inside the fullscreen screen, by way of the document itself.
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Shift+Tab');
    await expect(last).toBeFocused();
    await expect(transport).toHaveCSS('opacity', '1');
    await screenOf(page).locator('canvas').focus();
    await expect(transport).toHaveCSS('opacity', '0');
  });
});

test('the transport keeps an ink that reads on its scrim in the light theme', async ({ page }) => {
  await mockEditor(page, { theme: 'light' });
  await page.goto(editorUrl('code'));
  await goFullscreen(page);
  const light = 'rgb(250, 253, 255)';
  await expect(screenOf(page).getByRole('button', { name: 'Restart' })).toHaveCSS('color', light);
  // A switch brings no ground of its own when it is pointed at, as a button does.
  const auto = screenOf(page).getByRole('switch');
  await auto.hover();
  // Longer than the ink takes to change.
  await page.waitForTimeout(300);
  await expect(auto).toHaveCSS('color', light);
});

test.describe('the transport in fullscreen with less motion asked for', () => {
  test('comes and goes at once', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await serveGame(page, 'function _update() end');
    await page.goto(PLAY);
    await goFullscreen(page);
    await expect(transportOf(page)).toHaveCSS('transition-duration', '1e-05s');
    await expect(transportOf(page)).toHaveCSS('opacity', '0');
  });
});

for (const { name, viewport } of [
  { name: 'on its side', viewport: { width: 844, height: 390 } },
  { name: 'upright', viewport: { width: 390, height: 844 } },
]) {
  test.describe(`a phone held ${name}, in fullscreen`, () => {
    test.use({ viewport, hasTouch: true, isMobile: true });

    test('keeps the transport in sight, and the pad clear of it', async ({ page }) => {
      await servePreset(page, 'classic');
      await page.goto(PLAY);
      await expect(screenOf(page).getByRole('button', { name: 'Pause' })).toBeVisible();
      await goFullscreen(page);
      const transport = transportOf(page);
      const keys = page.locator('nc-virtual-pad [data-nc-control]:visible');
      await expect(keys).toHaveCount(9);
      const clear = async (): Promise<boolean> => {
        const band = await rectOf(transport);
        return keys.evaluateAll(
          (elements, { top, bottom }) =>
            elements.every((element) => {
              const key = element.getBoundingClientRect();
              return key.top >= 0 && (key.bottom <= top || key.top >= bottom);
            }),
          { top: band.top, bottom: band.bottom },
        );
      };
      await expect.poll(clear).toBe(true);
      await page.waitForTimeout(3500);
      await expect(transport).toHaveCSS('opacity', '1');
    });
  });
}
