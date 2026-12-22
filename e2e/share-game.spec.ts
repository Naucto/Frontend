import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';

import jsQR from 'jsqr';

import { uuidOf } from '../packages/api-client/testing';
import { expect, type Locator, type Page, test } from './fixtures';
import { PLAY, release, serveGame } from './mocks/game';
import { mockHostedRoom } from './mocks/netplay';
import { answer, mockSignedIn } from './mocks/session';

const COVER = 'https://cdn.e2e/covers/cave-diver.png';
/** A name that breaks an address or an attribute that does not escape it. */
const GAME = { ...release, name: 'Cave & "Diver"', coverUrl: COVER };

const openPanel = async (page: Page): Promise<Locator> => {
  await page.getByRole('button', { name: 'Share', exact: true }).click();
  const panel = page.getByRole('dialog', { name: 'Share' });
  await expect(panel).toBeVisible();
  return panel;
};

const openEmbed = async (page: Page): Promise<Locator> => {
  await (await openPanel(page)).getByRole('button', { name: 'Embed on a site' }).click();
  const dialog = page.locator('nc-embed-game');
  await expect(dialog.getByRole('heading', { name: `Embed ${GAME.name}` })).toBeVisible();
  return dialog;
};

/** What the transport of the game screen offers, whatever lies over the page. */
const running = (page: Page): Locator =>
  page.locator(
    'nc-game-screen button[aria-label="Pause"], nc-game-screen button[aria-label="Play"]',
  );

/** What a phone's camera reads off the picture of `element`. */
const readQr = async (page: Page, element: Locator): Promise<string | undefined> => {
  const png = (await element.screenshot({ scale: 'css' })).toString('base64');
  const { data, width, height } = await page.evaluate(async (base64: string) => {
    const image = new Image();
    image.src = `data:image/png;base64,${base64}`;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext('2d');
    context?.drawImage(image, 0, 0);
    const pixels = context?.getImageData(0, 0, image.width, image.height);
    return { data: [...(pixels?.data ?? [])], width: image.width, height: image.height };
  }, png);
  return jsQR(Uint8ClampedArray.from(data), width, height, { inversionAttempts: 'dontInvert' })
    ?.data;
};

test.describe('sharing a published game', () => {
  test.beforeEach(async ({ page }) => {
    await serveGame(page, 'function _update() end');
    await page.route(`**/projects/releases/${release.id}`, answer(200, GAME));
  });

  test('gives a visitor with no account the link and the apps, and calls none of them', async ({
    page,
    context,
    baseURL,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const asked = new Set<string>();
    page.on('request', (request) => asked.add(new URL(request.url()).host));
    await page.goto(PLAY);
    const panel = await openPanel(page);
    const link = `${String(baseURL)}${PLAY}`;

    await expect(panel).toContainText(link);
    await panel.getByRole('button', { name: 'Copy link' }).click();
    await expect(panel.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(link);

    const apps = panel.getByRole('link');
    await expect(apps).toHaveCount(5);
    for (const name of ['Bluesky', 'X', 'Mastodon', 'Telegram']) {
      const app = panel.getByRole('link', { name: `Share on ${name}`, exact: true });
      await expect(app).toHaveAttribute('target', '_blank');
      await expect(app).toHaveAttribute('rel', 'noopener noreferrer');
      await expect(app).toHaveAttribute('href', new RegExp(encodeURIComponent(link)));
    }
    const mail = panel.getByRole('link', { name: 'Send by email' });
    await expect(mail).toHaveAttribute('target', '_blank');
    await mail.hover();
    await expect(page.getByRole('tooltip')).toHaveText('Send by email');
    expect([...asked].filter((host) => /bsky|x\.com|mastodon|t\.me|telegram/.test(host))).toEqual(
      [],
    );
  });

  for (const colorScheme of ['dark', 'light'] as const) {
    test(`draws a QR code a camera reads, in the ${colorScheme} theme`, async ({
      page,
      baseURL,
    }) => {
      await page.emulateMedia({ colorScheme });
      await page.goto(PLAY);
      const panel = await openPanel(page);
      await panel.getByRole('button', { name: 'QR code' }).press('Enter');
      const code = panel.getByRole('img', { name: `QR code that opens ${GAME.name} on Naucto` });
      await expect(code).toBeVisible();
      await expect(panel.getByRole('link')).toHaveCount(0);
      expect(await readQr(page, code)).toBe(`${String(baseURL)}${PLAY}`);

      const back = panel.getByRole('button', { name: 'Apps and networks' });
      await expect(back).toBeFocused();
      await back.press('Enter');
      await expect(code).toHaveCount(0);
      await expect(panel.getByRole('button', { name: 'QR code' })).toBeFocused();
      await expect(panel.getByRole('link')).toHaveCount(5);
    });
  }

  test('previews the cover and never a second game', async ({ page }) => {
    await page.goto(PLAY);
    const dialog = await openEmbed(page);
    await expect(dialog.locator('img').first()).toHaveAttribute('src', COVER);
    await expect(dialog.locator('canvas, iframe')).toHaveCount(0);
    await expect(dialog.locator('nc-play-mark')).toHaveCount(1);
    await dialog.getByRole('switch', { name: 'Start on its own' }).click();
    await expect(dialog.locator('nc-play-mark')).toHaveCount(0);
  });

  /**
   * The code is pasted as it reads into a page of another origin, which frames the real embed. The
   * page is served for real, since Chromium lets no page but a local one frame a local address.
   */
  test.describe('the code, pasted into another site', () => {
    let site: Server | undefined;

    const paste = async (page: Page, code: string): Promise<Locator> => {
      const server = createServer((_, response) => {
        response.setHeader('content-type', 'text/html');
        response.end(
          `<!doctype html><body style="margin: 0"><div style="width: 900px">${code}</div>`,
        );
      });
      site = server;
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      const { port } = server.address() as AddressInfo;
      const address = `http://127.0.0.1:${String(port)}/`;
      await page.route(address, (route) => route.continue());
      await page.goto(address);
      return page.locator('iframe');
    };

    test.afterEach(() => {
      site?.closeAllConnections();
      site?.close();
    });

    test('fills the width it is given, and waits for a press', async ({ page }) => {
      await page.goto(PLAY);
      const dialog = await openEmbed(page);
      const frame = await paste(page, await dialog.locator('code').innerText());
      expect(await frame.boundingBox()).toMatchObject({ width: 900, height: 506.25 });
      await expect(frame).toHaveAttribute('title', GAME.name);

      const game = frame.contentFrame();
      await expect(game.getByRole('button', { name: 'Play', exact: true }).first()).toBeVisible();
      await expect(
        game.locator('nc-game-screen').getByText(GAME.name, { exact: true }),
      ).toHaveCount(0);
    });

    test('takes a width of its own, the title and the start', async ({ page }) => {
      await page.goto(PLAY);
      const dialog = await openEmbed(page);
      await dialog.getByRole('switch', { name: 'Full size' }).click();
      const width = dialog.getByRole('textbox', { name: 'Width' });
      await width.fill('475');
      await width.press('Enter');
      await expect(width).toHaveValue('480');
      await expect(dialog).toContainText('270 px');
      await dialog.getByRole('switch', { name: 'Show the title' }).click();
      await dialog.getByRole('switch', { name: 'Start on its own' }).click();
      await expect(dialog.locator('code')).toContainText('?title=1&amp;autoplay=1');

      const frame = await paste(page, await dialog.locator('code').innerText());
      expect(await frame.boundingBox()).toMatchObject({ width: 480, height: 270 });
      const game = frame.contentFrame();
      await expect(game.getByRole('button', { name: 'Pause' })).toBeAttached();
      await expect(
        game.locator('nc-game-screen').getByText(GAME.name, { exact: true }),
      ).toBeAttached();
    });
  });

  test('holds the game from the panel to the end of the dialog, then lets it go on', async ({
    page,
  }) => {
    await page.goto(PLAY);
    await expect(running(page)).toHaveAttribute('aria-label', 'Pause');

    const panel = await openPanel(page);
    await expect(running(page)).toHaveAttribute('aria-label', 'Play');
    await panel.getByRole('button', { name: 'Embed on a site' }).click();
    const dialog = page.locator('nc-embed-game');
    await expect(dialog).toBeVisible();
    await expect(running(page)).toHaveAttribute('aria-label', 'Play');
    // The keyboard is in the dialog, not left on the button under it.
    await expect(dialog.getByRole('button', { name: 'Close' })).toBeFocused();

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(running(page)).toHaveAttribute('aria-label', 'Pause');
    await expect(page.locator('nc-game-screen canvas')).toBeFocused();
  });

  test('leaves a paused game paused', async ({ page }) => {
    await page.goto(PLAY);
    await page.getByRole('button', { name: 'Pause' }).click();
    await openPanel(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(running(page)).toHaveAttribute('aria-label', 'Play');
  });
});

/** A host that stops stepping leaves everyone at its table waiting. */
test('sharing from a session never stops the game under the other players', async ({ page }) => {
  await serveGame(page, 'function _init()\n  net.host({ max_players = 4 })\nend');
  await mockSignedIn(page);
  await mockHostedRoom(page, '5b1d2a0e-93c4-4f6e-8a57-0c7de1f2a934', [
    { userId: uuidOf(1), username: 'alexis', nickname: 'alexis', host: true, playerId: 1042 },
  ]);
  await page.goto(PLAY);
  const host = page.getByRole('dialog');
  await host.getByRole('button', { name: 'Start hosting' }).click();
  await host.getByRole('button', { name: 'Done' }).click();
  await expect(running(page)).toHaveAttribute('aria-label', 'Pause');

  await openPanel(page);
  await page.waitForTimeout(300);
  await expect(running(page)).toHaveAttribute('aria-label', 'Pause');
});

for (const [what, status, body] of [
  ['not published', 404, { statusCode: 404 }],
  ['withheld', 403, { statusCode: 403, code: 'PROJECT_HIDDEN' }],
] as const) {
  test(`a game that is ${what} has nothing to share`, async ({ page }) => {
    await page.route('**/auth/refresh', answer(401, {}));
    await page.route(`**/projects/releases/${release.id}`, answer(status, body));
    await page.goto(PLAY);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Share', exact: true })).toHaveCount(0);
  });
}
