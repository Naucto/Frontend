import { uuidOf } from '../packages/api-client/testing';
import { expect, type Page, test } from './fixtures';
import { PLAY, release, serveGame, servePreset } from './mocks/game';
import { setGamepads } from './mocks/gamepads';
import { connection, mockHostedRoom, ROOM } from './mocks/netplay';
import { answer, mockSignedIn } from './mocks/session';

/**
 * The game starts with the page, so a screen stays idle only while it waits for something: here a
 * session a signed-out visitor was invited to, which the strip over it offers to sign in for.
 */
const IDLE = `${PLAY}?session=${ROOM.sessionUuid}`;

test.describe('play page', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/auth/refresh', answer(401, {}));
    await page.route(`**/projects/releases/${release.id}`, answer(200, release));
  });

  /** The server answers any address with the app: only the page can say there is no such game. */
  test('a game that is gone is kept out of search results, one that failed is not', async ({
    page,
  }) => {
    const robots = page.locator('meta[name="robots"]');
    await page.route(`**/projects/releases/${release.id}`, answer(404, { statusCode: 404 }));
    await page.goto(PLAY);
    await expect(page.getByRole('heading', { level: 1, name: 'Nothing here' })).toBeVisible();
    await expect(robots).toHaveAttribute('content', 'noindex');

    await page.route(`**/projects/releases/${release.id}`, answer(500, { statusCode: 500 }));
    await page.reload();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(robots).toHaveCount(0);
  });

  /** REMIX asks a signed-out reader to sign in over the page, then forks. */
  test('remix asks a signed-out reader to sign in, then forks', async ({ page }) => {
    await page.route('**/auth/login', answer(200, { access_token: 'token' }));
    await page.route(
      '**/users/profile',
      answer(200, {
        id: uuidOf(9),
        email: 'kay@example.com',
        username: 'kay',
        nickname: null,
        createdAt: '2026-09-01T00:00:00.000Z',
      }),
    );
    await page.route(
      `**/projects/${release.id}/fork`,
      answer(201, { id: uuidOf(77), name: 'Cave Diver (remix)' }),
    );

    await page.goto(PLAY);
    const remix = page.getByRole('button', { name: 'Remix' });
    await expect(remix).toBeEnabled();
    await remix.click();

    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(dialog.getByLabel('Email')).toBeFocused();
    await dialog.getByLabel('Email').fill('kay@example.com');
    await dialog.getByLabel('Password').fill('correct horse battery staple');
    const forked = page.waitForRequest(`**/projects/${release.id}/fork`);
    await dialog.getByRole('button', { name: 'Sign in' }).click();

    expect((await forked).method()).toBe('POST');
    await expect(page).toHaveURL(new RegExp(`/edit/${uuidOf(77)}`));
  });

  test('cancelling the sign-in leaves the page where it was', async ({ page }) => {
    await page.goto(PLAY);
    await expect(page).toHaveTitle(`${release.name} — Naucto`);
    await page.getByRole('button', { name: 'Remix' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`${PLAY}$`));
  });
});

/**
 * A published game that errors has no console for the player to read. The screen says it stopped,
 * names the line, and offers a restart, instead of freezing on its last frame.
 */
test('a game that errors tells the player, and restarts from the banner', async ({ page }) => {
  await serveGame(page, 'function _update()\n  local t = nil\n  t.x = 1\nend');

  await page.goto(PLAY);
  const alert = page.getByRole('alert');
  await expect(alert).toContainText('The game stopped on an error');
  // Under the game's h1, which comes first though the panel beside shows the name.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cave Diver');
  await expect(alert.getByRole('heading', { level: 2 })).toHaveText('The game stopped on an error');
  await expect(alert).toContainText('main:3');
  await expect(alert).toContainText('update:');

  // Restart runs the game again from the top; it errors again, so the banner comes back.
  await alert.getByRole('button', { name: 'Restart' }).click();
  await expect(alert).toContainText('main:3');
});

/**
 * Shaders the browser refuses: a WebGL2 that is there and cannot draw. The person is told what one
 * without WebGL2 is, and the crash is reported, since it may be ours to fix.
 */
test('a WebGL2 that cannot draw the screen is told like a missing one, and reported', async ({
  page,
}) => {
  await serveGame(page, 'function _update() end');
  const crashes: string[] = [];
  await page.route('**/reports/crash', (route) => {
    crashes.push(route.request().postData() ?? '');
    return route.fulfill({ status: 204 });
  });
  await page.addInitScript(() => {
    WebGL2RenderingContext.prototype.getShaderParameter = () => false;
  });

  await page.goto(PLAY);
  const title = "This browser doesn't seem to support WebGL2";
  await page
    .getByRole('dialog', { name: title })
    .getByRole('button', { name: 'Close' })
    .last()
    .click();
  await expect(page.getByRole('alert').getByRole('heading', { level: 2 })).toHaveText(title);
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
  await expect.poll(() => crashes).toHaveLength(1);
  expect(crashes[0]).toContain('Shader compilation failed');
});

/** A page that fails says so under its one h1: the game's name when it came, the failure's when not. */
test.describe('a play page that fails', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/auth/refresh', answer(401, {}));
  });

  test('is titled by the failure when the game itself did not come', async ({ page }) => {
    await page.route(`**/projects/releases/${release.id}`, answer(500, {}));
    await page.goto(PLAY);

    // The client tries a server error twice more before it gives up.
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('This game would not start', {
      timeout: 15_000,
    });
  });

  test("keeps the game's name as its h1 when only its content failed", async ({ page }) => {
    await serveGame(page, 'function _update() end');
    await page.route('**/e2e/game.bin', (route) => route.fulfill({ status: 500, body: '' }));
    await page.goto(PLAY);

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cave Diver');
    await expect(page.getByRole('alert').getByRole('heading', { level: 2 })).toHaveText(
      'This game would not start',
    );
  });
});

/**
 * The words come from the document, so the table is right before the game has run: nothing here
 * presses Play, and the screen waits for a session. The served game predates actions of its own, so what it shows is what opening it
 * gave it: the nine it always had, under the names its author gave some, with the keys they had.
 */
test('how to play shows the actions an old game is given, under the names it gave them', async ({
  page,
}) => {
  await serveGame(page, 'function _update() end', {
    actions: [{ action: 'a', label: 'Jump' }],
  });

  await page.goto(IDLE);
  const howTo = page.locator('nc-how-to-play');
  await expect(howTo.getByRole('heading', { name: 'How to play' })).toBeVisible();
  await expect(howTo.getByRole('rowheader')).toHaveCount(9);
  await expect(howTo.getByRole('rowheader').first()).toHaveText('Left');
  const jump = howTo.getByRole('row', { name: /Jump/ });
  await expect(jump.locator('nc-input-cap')).toHaveText(['x', 'Space', 'n', 'A']);
});

test.describe('how to play', () => {
  test('stands between the screen and the comments, a row per action of a one-player game', async ({
    page,
  }) => {
    await servePreset(page, 'platformer');
    await page.goto(PLAY);

    const howTo = page.locator('nc-how-to-play');
    await expect(howTo.getByRole('table')).toHaveCount(2);
    await expect(howTo.getByRole('columnheader')).toHaveText([
      'Action',
      'Keys',
      'Pad',
      'Action',
      'Keys',
      'Pad',
    ]);
    const jump = howTo.getByRole('row', { name: /Jump/ });
    await expect(jump.getByRole('rowheader')).toContainText('Hold to jump higher');
    const keys = jump.getByRole('cell').first();
    await expect(keys.locator('nc-input-cap')).toHaveText(['Space', 'up', 'w', 'z']);
    await expect(keys.getByText('or', { exact: true })).toHaveCount(3);
    await expect(jump.getByRole('cell').last().locator('nc-input-cap')).toHaveText(['A']);
    await expect(howTo.getByRole('rowheader', { name: 'Crouch', exact: true })).toBeVisible();

    const [screen, table, comments] = await Promise.all(
      [page.locator('nc-game-screen'), howTo, page.locator('nc-comments')].map((part) =>
        part.boundingBox(),
      ),
    );
    expect(table?.y).toBeGreaterThan((screen?.y ?? 0) + (screen?.height ?? 0) - 1);
    expect(comments?.y).toBeGreaterThan((table?.y ?? 0) + (table?.height ?? 0) - 1);
    await expect(page.locator('aside nc-how-to-play')).toHaveCount(0);
  });

  test('gives each keyboard player a column in a two-player game', async ({ page }) => {
    await servePreset(page, 'two-players');
    await page.goto(PLAY);

    const table = page.locator('nc-how-to-play').getByRole('table').first();
    await expect(table.getByRole('columnheader')).toHaveText(['Action', /P1/, /P2/, 'Pad']);
    const left = table.getByRole('row', { name: 'Left' });
    await expect(left.getByRole('cell').nth(0).locator('nc-input-cap')).toHaveText(['a', 'q']);
    await expect(left.getByRole('cell').nth(1).locator('nc-input-cap')).toHaveText(['left']);
  });

  test('folds away, and is still folded when the page is opened again', async ({ page }) => {
    await servePreset(page, 'platformer');
    await page.goto(PLAY);
    const howTo = page.locator('nc-how-to-play');
    await expect(howTo.getByRole('table')).toHaveCount(2);

    const fold = howTo.getByRole('button', { name: 'How to play' });
    await expect(fold).toHaveAttribute('aria-expanded', 'true');
    await fold.click();
    await expect(howTo.getByRole('table')).toHaveCount(0);
    await expect(howTo.getByRole('heading', { name: 'How to play' })).toBeVisible();

    await page.reload();
    const show = howTo.getByRole('button', { name: 'How to play' });
    await expect(show).toHaveAttribute('aria-expanded', 'false');
    await expect(howTo.getByRole('table')).toHaveCount(0);

    await show.click();
    await expect(howTo.getByRole('table')).toHaveCount(2);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('keeps every table inside the page', async ({ page }) => {
      await servePreset(page, 'two-players');
      await page.goto(PLAY);
      const tables = page.locator('nc-how-to-play').getByRole('table');
      await expect(tables).toHaveCount(2);

      for (const table of await tables.all()) {
        const box = await table.boundingBox();
        expect(box?.x).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390);
      }
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(overflow.scroll).toBeLessThanOrEqual(overflow.client + 1);
    });
  });

  test.describe('on a touch device', () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

    test('shows the control of the on-screen pad instead of keys', async ({ page }) => {
      await servePreset(page, 'platformer');
      await page.goto(PLAY);

      const table = page.locator('nc-how-to-play').getByRole('table').first();
      await expect(table.getByRole('columnheader')).toHaveText(['Action', 'Touch']);
      await expect(table.getByRole('row', { name: /Jump/ }).locator('nc-input-cap')).toHaveText([
        'A',
      ]);
    });

    test('fits the nine controls of the pad in the screen, at its largest size', async ({
      page,
    }) => {
      await page.addInitScript(() => {
        localStorage.setItem('naucto.pad-layout', JSON.stringify({ size: 140, opacity: 85 }));
      });
      await servePreset(page, 'classic');
      await page.goto(PLAY);

      const keys = page.locator('nc-virtual-pad [data-nc-control]:visible');
      await expect(keys).toHaveCount(9);
      const boxes = await keys.evaluateAll((elements) =>
        elements.map((element) => element.getBoundingClientRect().toJSON() as DOMRect),
      );
      for (const box of boxes) {
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(390);
        expect(box.width).toBe(Math.round(box.width));
        expect(box.left).toBe(Math.round(box.left));
      }
      const apart = (a: DOMRect, b: DOMRect): boolean =>
        a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
      for (const [i, box] of boxes.entries()) {
        for (const other of boxes.slice(i + 1)) {
          expect(apart(box, other)).toBe(true);
        }
      }
      const overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }));
      expect(overflow.scroll).toBeLessThanOrEqual(overflow.client);
    });
  });
});

test.describe('controls of the player', () => {
  const TEST_PAD = { id: 'Test Pad (STANDARD GAMEPAD Vendor: 0000 Product: 0000)' };

  test('the gear of the transport opens the controls over the game', async ({ page }) => {
    await setGamepads(page, []);
    await servePreset(page, 'platformer');
    await page.goto(PLAY);

    await page.getByRole('button', { name: 'Controls' }).click();
    const dialog = page.locator('nc-controls-dialog');
    await expect(dialog.getByRole('heading', { name: 'Controls', exact: true })).toBeVisible();
    await expect(dialog.getByRole('heading', { name: 'No gamepad connected' })).toBeVisible();
    await expect(dialog.getByRole('slider', { name: 'Size' })).toBeVisible();
    await expect(dialog.getByRole('slider', { name: 'Opacity' })).toBeVisible();

    await setGamepads(page, [TEST_PAD]);
    await expect(dialog.getByRole('button', { name: 'Plays as player 1' })).toBeVisible();
    await expect(dialog.locator('[data-pad="0"]')).toContainText('Test Pad');
    await expect(dialog.locator('[data-pad="0"]')).not.toContainText('STANDARD');

    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('button', { name: 'Gamepads' })).toHaveCount(0);
  });

  test('a held button and a leaning stick light on the drawn gamepad, live', async ({ page }) => {
    await setGamepads(page, [TEST_PAD]);
    await servePreset(page, 'platformer');
    await page.goto(PLAY);
    await page.getByRole('button', { name: 'Controls' }).click();
    const pad = page.locator('nc-controls-dialog [data-pad="0"]');
    await expect(pad.locator('[data-part]')).toHaveCount(16);
    await expect(pad.locator('[data-lit]')).toHaveCount(0);

    await setGamepads(page, [{ ...TEST_PAD, held: [0, 12], axes: [-1, 0, 0, 0] }]);
    await expect(pad.locator('[data-part="a"]')).toHaveAttribute('data-lit', '');
    await expect(pad.locator('[data-part="dpad-up"]')).toHaveAttribute('data-lit', '');
    await expect(pad.locator('[data-part="ls"]')).toHaveAttribute('data-lit', '');
    await expect(pad.locator('[data-lit]')).toHaveCount(3);
    const lit = await pad
      .locator('[data-part="a"] .face')
      .evaluate((face) => getComputedStyle(face).fill);
    expect(lit).toBe('rgb(255, 209, 0)');

    await setGamepads(page, [TEST_PAD]);
    await expect(pad.locator('[data-lit]')).toHaveCount(0);
  });

  /**
   * The game says which player pressed the one way a player can see: it stops on an error that
   * names it.
   */
  test('a gamepad seated as another player plays as that player in the running game', async ({
    page,
  }) => {
    await setGamepads(page, [TEST_PAD]);
    await serveGame(
      page,
      [
        'function _update()',
        '  if input.btnp("a", 2) then error("player two pressed a") end',
        '  if input.btnp("a") then error("player one pressed a") end',
        'end',
      ].join('\n'),
    );
    await page.goto(PLAY);
    const alert = page.getByRole('alert');
    await expect(page.locator('nc-game-screen canvas')).toBeFocused();

    await setGamepads(page, [{ ...TEST_PAD, held: [0] }]);
    await expect(alert).toContainText('player one pressed a');
    await setGamepads(page, [TEST_PAD]);
    await alert.getByRole('button', { name: 'Restart' }).click();
    await expect(alert).toHaveCount(0);

    await page.getByRole('button', { name: 'Controls' }).click();
    const dialog = page.locator('nc-controls-dialog');
    await dialog.getByRole('button', { name: 'Plays as player 1' }).click();
    const seats = page.getByRole('menu').getByRole('menuitemradio');
    await expect(seats).toHaveText([/P1\s*This gamepad/, /P2\s*Free/, /P3\s*Free/, /P4\s*Free/]);
    await seats.nth(1).click();
    await expect(dialog.getByRole('button', { name: 'Plays as player 2' })).toBeVisible();
    await expect(dialog.locator('article').first()).toContainText('P1 open');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('nc-game-screen canvas')).toBeFocused();

    await setGamepads(page, [{ ...TEST_PAD, held: [0] }]);
    await expect(alert).toContainText('player two pressed a');
  });
});

/**
 * A published game has no console, so the game says it read the action the one way a player can
 * see: it stops on an error that names it. The code is a v1 game's, read through every migration.
 */
test('a game saved before it had actions of its own answers to the keys it always had', async ({
  page,
}) => {
  await serveGame(
    page,
    [
      'function _update()',
      '  if input.btn("right", 2) then error("player two goes right") end',
      '  if input.btnp("a") then error("player one pressed a") end',
      'end',
    ].join('\n'),
  );

  await page.goto(PLAY);
  const alert = page.getByRole('alert');
  // The game starts with the page and holds the keyboard: nothing is pressed first.
  await expect(page.locator('nc-game-screen canvas')).toBeFocused();
  // A key no action holds, and player one's own "right": neither is what the code reads.
  await page.keyboard.down('F8');
  await page.keyboard.down('ArrowRight');
  await page.waitForTimeout(200);
  await page.keyboard.up('F8');
  await page.keyboard.up('ArrowRight');
  await expect(alert).toHaveCount(0);

  await page.keyboard.down('l');
  await expect(alert).toContainText('player two goes right');
  await page.keyboard.up('l');

  await alert.getByRole('button', { name: 'Restart' }).click();
  await expect(alert).toHaveCount(0);
  await page.keyboard.down('Space');
  await expect(alert).toContainText('player one pressed a');
  await page.keyboard.up('Space');
});

/**
 * The canvas holds the keys a running game plays with, Tab among them, and the keyboard can always
 * leave it: Shift+Tab whenever, Tab while the game does not run. A screen reader is told what the
 * game is and how to leave, without a word on screen.
 */
test('the game screen says what the game is, and the keyboard can always leave it', async ({
  page,
}) => {
  await serveGame(page, 'function _update() end');
  await page.goto(PLAY);
  const canvas = page.getByRole('application', { name: /Game screen/ });
  await expect(canvas).toHaveAccessibleDescription(/^Cave Diver\. Dive\. Shift\+Tab leaves/);

  // The game starts with the page and holds the keyboard.
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(canvas).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(canvas).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(canvas).not.toBeFocused();

  await page.getByRole('button', { name: 'Pause' }).click();
  await canvas.focus();
  await page.keyboard.press('Tab');
  await expect(canvas).not.toBeFocused();
});

/**
 * Where the keyboard is must be seen (RGAA 10.7): the canvas draws no outline, so its screen frames
 * itself from the inside in the active ink when Tab brings the keyboard to it, over the Play button
 * that covers an idle game.
 */
test('the game screen frames itself when Shift+Tab reaches it from the Play button', async ({
  page,
}) => {
  await serveGame(page, 'function _update() end');
  await page.goto(IDLE);
  const canvas = page.getByRole('application', { name: /Game screen/ });
  const frame = (): Promise<string> =>
    canvas.locator('..').evaluate((screen) => getComputedStyle(screen, '::after').boxShadow);
  const ink = await page.evaluate(() => {
    const probe = document.createElement('span');
    probe.style.color = 'var(--color-active-ink)';
    document.body.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  const lit = `${ink} 0px 0px 0px 3px inset`;
  expect(await frame()).not.toContain(lit);

  // The Play button over the idle game follows the canvas: going back from it reaches the canvas.
  await page
    .locator('nc-game-screen')
    .getByRole('button', { name: 'Play', exact: true })
    .first()
    .focus();
  await page.keyboard.press('Shift+Tab');
  await expect(canvas).toBeFocused();
  await expect.poll(frame).toContain(lit);
  const layer = await canvas.locator('..').evaluate((screen) => {
    const after = getComputedStyle(screen, '::after');
    return { position: after.position, inset: after.inset, events: after.pointerEvents };
  });
  expect(layer).toEqual({ position: 'absolute', inset: '0px', events: 'none' });

  await page.keyboard.press('Tab');
  await expect.poll(frame).not.toContain(lit);
});

/**
 * The frame says "you tabbed here" and nothing more: the first key or press of the game puts it
 * out, so it never sits over a game being played (see "Deliberate divergences" in AGENTS.md).
 */
test('the frame of a running game shows when Tab reaches it and goes at the first key or press', async ({
  page,
}) => {
  await serveGame(page, 'function _update() end');
  await page.goto(PLAY);
  const canvas = page.getByRole('application', { name: /Game screen/ });
  const frame = (): Promise<string> =>
    canvas.locator('..').evaluate((screen) => getComputedStyle(screen, '::after').boxShadow);
  const lit = /inset/;

  // The game starts with the page and takes the keyboard without a frame.
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(canvas).toBeFocused();
  expect(await frame()).not.toMatch(lit);

  await page.keyboard.press('Shift+Tab');
  await expect(canvas).not.toBeFocused();
  await page.keyboard.press('Tab');
  await expect(canvas).toBeFocused();
  await expect.poll(frame).toMatch(lit);

  await page.keyboard.press('ArrowLeft');
  await expect.poll(frame).not.toMatch(lit);
  await expect(canvas).toBeFocused();

  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect.poll(frame).toMatch(lit);
  await canvas.click();
  await expect.poll(frame).not.toMatch(lit);
  await expect(canvas).toBeFocused();

  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(canvas).toBeFocused();
  await expect.poll(frame).toMatch(lit);
});

/**
 * A room is created reached by its code, which is what mints the code, and listed right after: the
 * host dialog then shows both the code and the switch on.
 */
test('a game that asks for a listed room gets one, and the host dialog says so', async ({
  page,
}) => {
  const uuid = '5b1d2a0e-93c4-4f6e-8a57-0c7de1f2a934';
  const asked: unknown[] = [];
  await serveGame(
    page,
    'function _init()\n  net.host({ listed = true, title = "Friday night" })\nend',
  );
  await mockSignedIn(page);
  await page.route('**/game-sessions', (route) => {
    asked.push(route.request().postDataJSON());
    return answer(201, connection(uuid, 1, 'ABCD2345'))(route);
  });
  await page.route(`**/game-sessions/${uuid}`, (route) => {
    if (route.request().method() === 'PATCH') {
      asked.push(route.request().postDataJSON());
    }
    return answer(200, { sessionUuid: uuid, visibility: 'PUBLIC' })(route);
  });
  await page.routeWebSocket(/e2e-game-socket/, () => undefined);

  await page.goto(PLAY);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Start hosting' }).click();

  await expect(dialog.getByRole('switch', { name: 'Listed in browse' })).toBeChecked();
  await expect(dialog).toContainText('ABCD2345');
  expect(asked).toEqual([
    {
      projectId: release.id,
      title: 'Friday night',
      maxPlayers: 2,
      visibility: 'INVITE_CODE',
      editorTest: false,
    },
    { visibility: 'PUBLIC' },
  ]);
});

/** Published games add to it and print it: what the server gives a connection reaches Lua whole. */
test('a game that hosts reads its player number as an integer it can compute on', async ({
  page,
}) => {
  const uuid = '5b1d2a0e-93c4-4f6e-8a57-0c7de1f2a934';
  await serveGame(
    page,
    [
      'local hosted',
      'function _init()',
      '  net.host({ title = "Friday night" }, function() hosted = true end)',
      'end',
      'function _update()',
      '  if hosted then',
      '    error(math.type(net.id()) .. " " .. net.id() .. ", then " .. net.id() + 1)',
      '  end',
      'end',
    ].join('\n'),
  );
  await mockSignedIn(page);
  await page.route('**/game-sessions', answer(201, connection(uuid, 1042, 'ABCD2345')));
  await page.routeWebSocket(/e2e-game-socket/, () => undefined);

  await page.goto(PLAY);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Start hosting' }).click();
  await dialog.getByRole('button', { name: 'Done' }).click();

  await expect(page.getByRole('alert')).toContainText('integer 1042, then 1043');
});

/**
 * The table names a player by a number and the roster says whose it is: the one way a seat gets a
 * name and a face. A number the roster does not hold stays a number, with neither.
 */
test('the host dialog names and draws whoever sits down from the roster of the session', async ({
  page,
}) => {
  const uuid = '5b1d2a0e-93c4-4f6e-8a57-0c7de1f2a934';
  await serveGame(page, 'function _init()\n  net.host({ max_players = 4 })\nend');
  await mockSignedIn(page);
  const room = await mockHostedRoom(page, uuid, [
    { userId: uuidOf(1), username: 'alexis', nickname: 'alexis', host: true, playerId: 1042 },
    { userId: uuidOf(12), username: 'lea', nickname: 'Léa', host: false, playerId: 1043 },
  ]);

  await page.goto(PLAY);
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Start hosting' }).click();
  const seats = dialog.locator('nc-avatar');
  await expect(seats).toHaveCount(1);

  await expect.poll(() => room.sit(1043)).toBe(true);
  await expect(seats).toHaveCount(2);
  await expect(seats.nth(1)).toHaveAccessibleName('Léa');
  await expect(seats.nth(1).locator('img')).toHaveAttribute('src', '/img/logo.svg');

  room.sit(987654321);
  await expect(seats).toHaveCount(3);
  await expect(seats.nth(2)).toHaveAccessibleName('player 987654321');
  await expect(seats.nth(2).locator('img')).toHaveCount(0);
  await expect(seats.nth(1)).toHaveAccessibleName('Léa');
});

test.describe('the Play mark over an idle screen', () => {
  const side = async (page: Page): Promise<number[]> => {
    const play = page.locator('nc-game-screen').getByRole('button', { name: 'Play' }).first();
    await expect(play).toBeVisible();

    return play
      .locator('svg:visible')
      .evaluateAll((marks) => marks.map((mark) => mark.getBoundingClientRect().width));
  };

  test('is the 24 drawing at twice its size on a screen wide enough for it', async ({ page }) => {
    await serveGame(page, 'function _update() end');
    await page.goto(IDLE);
    expect(await side(page)).toEqual([48]);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test('stays at 24', async ({ page }) => {
      await serveGame(page, 'function _update() end');
      await page.goto(IDLE);
      expect(await side(page)).toEqual([24]);
    });
  });
});
