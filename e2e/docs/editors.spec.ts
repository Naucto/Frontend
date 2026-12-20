import { readFileSync } from 'node:fs';

import { type Locator, type Page } from '@playwright/test';

import { editorUrl, mockEditor, projectRoute } from '../editor-mocks';
import { test } from '../fixtures';
import { PLAY, release } from '../mocks/game';
import { setGamepads } from '../mocks/gamepads';
import { answer } from '../mocks/session';
import { shoot } from './frame';

/**
 * The pictures the documentation shows of each editor, taken from one seeded game so that they
 * can be taken again when the app changes and still show the same thing.
 *
 * One shot per theme: the page shows whichever matches the theme it is read in. The game is the
 * Platformer the seed writes — sprites, a map, a song and code — built by `seed:content` into the
 * file `docs:shots` names, since the engine cannot be imported from a spec directly.
 */
const CONTENT_FILE = 'node_modules/.cache/docs-shots/platformer.bin';
const OUT = 'docs/content/editors/img';
const START_OUT = 'docs/content/img';
const THEMES = ['dark', 'light'] as const;

/**
 * The code Step 2 of Getting Started hands out, read off the page so the picture under Step 3 is
 * of the program the reader has just typed, whatever it becomes.
 */
const startCode = (): string => {
  const page = readFileSync('docs/content/getting-started.md', 'utf8');
  const step = page.slice(page.indexOf('## Step 2'));
  const code = /```\s*lua\n([\s\S]*?)```/.exec(step)?.[1];
  if (!code) {
    throw new Error('getting-started.md: Step 2 gives no lua block');
  }
  return code;
};

const CHARACTER = [
  '...##...',
  '..####..',
  '.#.##.#.',
  '.######.',
  '.######.',
  '..####..',
  '..#..#..',
  '..#..#..',
];

/**
 * Starts the game in the GAME tab's sidebar, grabs its frame and saves the cover the framing
 * dialog cuts from it, the way an author does: the mock keeps no picture, so what the page sends
 * is served back as the cover the project then says it has. With a theme, the dialog is pictured.
 */
async function playAndGrabCover(page: Page, theme?: (typeof THEMES)[number]): Promise<void> {
  await page.locator('nc-game-publishing').getByRole('button', { name: 'Play' }).first().click();
  await page.waitForTimeout(1500);
  let cover = Buffer.alloc(0);
  await page.route('**/e2e/cover.png', (route) =>
    route.fulfill({ status: 200, body: cover, contentType: 'image/png' }),
  );
  await page.route(projectRoute('image'), (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({ json: { url: 'http://localhost:3001/e2e/cover.png' } });
    }
    // The file is the one part of the form, between its headers and the closing boundary.
    const body = route.request().postDataBuffer() ?? Buffer.alloc(0);
    const boundary = body.subarray(0, body.indexOf('\r\n'));
    cover = body.subarray(body.indexOf('\r\n\r\n') + 4, body.lastIndexOf(boundary) - 2);
    return route.fulfill({ status: 201, json: { message: 'ok' } });
  });
  await page.getByRole('button', { name: 'Grab frame' }).click();
  const framing = page.getByRole('dialog', { name: 'Frame the cover' });
  await framing.locator('nc-floppy img').waitFor();
  // The hero starts at the left edge, which the window in the middle leaves out.
  await framing.getByRole('application').focus();
  for (let step = 0; step < 5; step++) {
    await page.keyboard.press('Shift+ArrowLeft');
  }
  if (theme) {
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400);
    await shoot(page, OUT, 'game-frame', theme, framing);
  }
  await framing.getByRole('button', { name: 'Save cover' }).click();
  const saved = page.getByText('Cover updated');
  await saved.waitFor();
  await saved.waitFor({ state: 'hidden' });
  // Off the button, which would be pictured lit: the pointer, and the focus the dialog gave back
  // to it, once its colour has faded back.
  await page.mouse.move(0, 0);
  await page.getByRole('button', { name: 'Grab frame' }).blur();
  await page.waitForTimeout(300);
}

const section = (page: Page, title: string): Locator =>
  page
    .locator('nc-section')
    .filter({ has: page.getByText(title, { exact: true }) })
    .first();

for (const theme of THEMES) {
  test.describe(`editors (${theme})`, () => {
    test.beforeEach(async ({ page }) => {
      // Read here and not at load: a test run that lists every project loads this file too, and
      // the game only exists once docs:shots has written it.
      await mockEditor(page, { theme, content: readFileSync(CONTENT_FILE) });
    });

    test('art: a new game', async ({ page }) => {
      // Served nothing, the editor opens the starter game: the moon on sprites 1, 2, 17 and 18,
      // the region on sprite 1, Lock off. The later route wins, so this stands in for the
      // Platformer of `beforeEach`.
      await mockEditor(page, { theme, name: 'Untitled game' });
      await page.goto(editorUrl('art'));
      await page.getByRole('img', { name: 'Sprite canvas' }).waitFor();
      await page.waitForTimeout(500);
      await shoot(page, OUT, 'art', theme);
    });

    test('art', async ({ page }) => {
      await page.goto(editorUrl('art'));
      await page.getByRole('img', { name: 'Sprite canvas' }).waitFor();
      await page.waitForTimeout(500);
      await shoot(page, OUT, 'art-tools', theme, page.locator('nc-tool-group').first());
      await shoot(page, OUT, 'art-sheet', theme, section(page, 'Sheet'));
      await page.getByRole('checkbox', { name: 'Flag 0' }).click();
      await shoot(page, OUT, 'art-flags', theme, section(page, 'Flags'));
      await shoot(page, OUT, 'art-palette', theme, section(page, 'Palette'));
      await page.getByRole('button', { name: 'Sheet size' }).click();
      // Narrower: the sprites renumber, and the dialog says what follows them.
      const width = page.getByRole('dialog').getByRole('textbox', { name: 'Width' });
      await width.fill('64');
      await width.press('Enter');
      await page
        .getByRole('dialog')
        .getByText(/map tiles follow/)
        .waitFor();
      await shoot(page, OUT, 'art-size-dialog-cost', theme, page.getByRole('dialog'));
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Presets' }).click();
      await shoot(page, OUT, 'art-presets', theme, page.locator('nc-popover-panel'));
      await page.keyboard.press('Escape');
      // A selection on the player sprites, and the bar that flips and turns it. Lock is off by
      // default, so the drag may cross the region.
      await page.getByRole('radio', { name: 'Select' }).click();
      const canvas = await page.getByRole('img', { name: 'Sprite canvas' }).boundingBox();
      if (!canvas) {
        throw new Error('no canvas');
      }
      const px = canvas.width / 128;
      await page.mouse.move(canvas.x + 1 * px, canvas.y + 1 * px);
      await page.mouse.down();
      await page.mouse.move(canvas.x + 30 * px, canvas.y + 7 * px, { steps: 6 });
      await page.mouse.up();
      const bar = page.getByRole('toolbar', { name: 'Transform the selection' });
      await bar.waitFor();
      await shoot(page, OUT, 'art-transform', theme, page.locator('nc-sprite-canvas'));
    });

    test('map', async ({ page }) => {
      await page.goto(editorUrl('map'));
      await page.getByRole('img', { name: 'Map canvas' }).waitFor();
      await page.waitForTimeout(500);
      await shoot(page, OUT, 'map', theme);
      await shoot(page, OUT, 'map-tools', theme, page.locator('nc-tool-group').first());
      // A brush of four tiles, dragged on the picker from the first cell to the one under the
      // second: sprites 0, 1, 16 and 17.
      const picker = await page.getByRole('application', { name: 'Tile picker' }).boundingBox();
      if (!picker) {
        throw new Error('no tile picker');
      }
      const cell = picker.width / 16;
      await page.mouse.move(picker.x + 0.5 * cell, picker.y + 0.5 * cell);
      await page.mouse.down();
      await page.mouse.move(picker.x + 1.5 * cell, picker.y + 1.5 * cell, { steps: 4 });
      await page.mouse.up();
      await page.waitForTimeout(200);
      await shoot(page, OUT, 'map-brush', theme, page.locator('nc-sheet-view').first());
      await shoot(page, OUT, 'map-minimap', theme, section(page, 'Whole map'));
      await page.getByRole('switch', { name: 'Flags' }).click();
      await page.mouse.move(0, 0);
      await page.waitForTimeout(300);
      await shoot(page, OUT, 'map-flags', theme);
    });

    test('getting started: the sprite and the code', async ({ page }) => {
      await mockEditor(page, { theme, name: 'Untitled game' });
      await page.goto(editorUrl('art'));
      const canvas = page.getByRole('img', { name: 'Sprite canvas' });
      await canvas.waitFor();
      await page.locator('nc-sheet-view svg').first().focus();
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('ArrowLeft');
      }
      for (let i = 0; i < 4; i++) {
        await page.keyboard.press('ArrowUp');
      }
      const box = await canvas.boundingBox();
      if (!box) {
        throw new Error('no canvas');
      }
      const px = box.width / 128;
      for (const [y, row] of CHARACTER.entries()) {
        for (let x = 0; x < row.length; x++) {
          if (row[x] === '#') {
            await page.mouse.click(box.x + (x + 0.5) * px, box.y + (y + 0.5) * px);
          }
        }
      }
      await page.mouse.move(0, 0);
      await page.waitForTimeout(500);
      await shoot(page, START_OUT, 'getting-started-art', theme);

      // The CODE tab of the same game, reached through the rail so the sprite stays: Step 2's
      // code pasted over the starter, then one Play.
      await page.locator('nc-rail').getByRole('button', { name: 'Code' }).click();
      await page.getByRole('tab', { name: 'main', exact: true }).waitFor();
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+a');
      await page.evaluate((code) => {
        const data = new DataTransfer();
        data.setData('text/plain', code);
        document
          .querySelector('.cm-content')
          ?.dispatchEvent(
            new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }),
          );
      }, startCode());
      await page.waitForTimeout(600);
      await page.getByRole('button', { name: 'Play' }).first().click();
      await page.waitForTimeout(800);
      await shoot(page, START_OUT, 'getting-started-code', theme);
    });

    test('code: the first run', async ({ page }) => {
      await mockEditor(page, { theme, name: 'Untitled game' });
      await page.goto(editorUrl('code'));
      await page.getByRole('tab', { name: 'main', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Play' }).first().click();
      await page.locator('nc-console-column').getByText('Welcome to Naucto!').waitFor();
      await page.waitForTimeout(500);
      await shoot(page, OUT, 'code', theme);
    });

    test('code', async ({ page }) => {
      await page.goto(editorUrl('code'));
      await page.getByRole('tab', { name: 'main', exact: true }).waitFor();
      await page.waitForTimeout(500);
      await shoot(page, OUT, 'code-console', theme, page.locator('nc-console-column'));
      // The reference, opened beside the console the way F1 opens it.
      await page.keyboard.press('F1');
      await page.locator('nc-doc-pane').waitFor();
      await page.waitForTimeout(300);
      await shoot(page, OUT, 'code-reference', theme);
      await shoot(page, OUT, 'code-reference-pane', theme, page.locator('nc-doc-pane'));
      // Wide enough for the reference to stand beside the console instead of in its place.
      await page.setViewportSize({ width: 1700, height: 900 });
      await page.waitForTimeout(300);
      await shoot(page, OUT, 'code-reference-split', theme);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByRole('button', { name: 'Swap back to the game' }).click();
      await page.locator('nc-doc-pane').waitFor({ state: 'hidden' });

      // Find and replace, with a pattern.
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+f');
      const search = page.locator('nc-search-bar');
      await search.getByRole('checkbox', { name: 'Regexp' }).click();
      await search.getByRole('textbox', { name: 'Find' }).fill('player\\.[xy]');
      await search.getByRole('button', { name: 'Replace', exact: true }).click();
      await search.getByRole('textbox', { name: 'Replace with' }).fill('me.$&');
      await page.waitForTimeout(200);
      await shoot(page, OUT, 'code-find', theme, search);
      await page.keyboard.press('Escape');

      // The signature of the call being written, argument in hand.
      await page.locator('.cm-content').click();
      await page.keyboard.press('Control+End');
      await page.keyboard.type('\ngfx.draw_sprite(0, ');
      const tip = page.locator('.cm-tooltip:has(.nc-doc-card__sig)');
      await tip.waitFor();
      await page.waitForTimeout(300);
      await shoot(page, OUT, 'code-signature', theme, tip);
      await page.keyboard.press('Escape');

      // A runtime error: the line, the gutter, the status bar, the Console badge and the halt.
      // Auto reruns the game after an edit, so the typing is left to settle before Play, and
      // nothing is edited between the halt and the picture.
      await page.keyboard.press('Control+a');
      await page.keyboard.type(
        'function _update()\n  local t = nil\n  t.x = 1\nend\nfunction _draw()\n  gfx.clear(0)\nend\n',
      );
      await page.waitForTimeout(600);
      await page.getByRole('button', { name: 'Play' }).first().click();
      await page.getByText('1 error').waitFor();
      await page.getByText('--- HALTED ---').waitFor();
      await page.waitForTimeout(300);
      await shoot(page, OUT, 'code-error', theme);

      for (const name of ['player', 'enemies']) {
        await page.getByRole('button', { name: 'New file' }).click();
        const dialog = page.getByRole('dialog');
        await dialog.getByRole('textbox', { name: 'Tab name' }).fill(name);
        await dialog.getByRole('button', { name: 'Create' }).click();
        await page.getByRole('tab', { name }).waitFor();
      }
      await page.waitForTimeout(300);
      await shoot(page, OUT, 'code-tabs', theme, page.locator('nc-tabs').first());
    });

    test('sound', async ({ page }) => {
      await page.route('**/features', (route) =>
        route.fulfill({ json: { monetization: false, analytics: false } }),
      );
      await page.goto(editorUrl('sound'));
      await page.getByRole('img', { name: 'Piano roll' }).waitFor();
      await page.waitForTimeout(500);
      const tab = (name: string): Locator =>
        page.getByRole('tab', { name: new RegExp(`^${name}`) });
      await shoot(page, OUT, 'sound', theme);
      await shoot(
        page,
        OUT,
        'sound-instruments',
        theme,
        page.locator('nc-instrument-list nc-panel-column').first(),
      );
      await shoot(page, OUT, 'sound-roll', theme, page.locator('nc-piano-roll'));
      await shoot(page, OUT, 'sound-transport', theme, page.locator('nc-note-sheet-editor header'));
      await page.getByRole('button', { name: 'Shortcuts' }).click();
      await page.getByRole('dialog', { name: 'Shortcuts' }).waitFor();
      await shoot(page, OUT, 'sound-help', theme, page.getByRole('dialog', { name: 'Shortcuts' }));
      await page.keyboard.press('Escape');

      await tab('Instruments').click();
      await page.locator('nc-instrument-inspector').waitFor();
      await shoot(page, OUT, 'sound-inspector', theme, page.locator('nc-instrument-editor'));

      await tab('SFX').click();
      await page.getByRole('img', { name: 'Piano roll' }).waitFor();
      await page.waitForTimeout(200);
      await shoot(page, OUT, 'sound-sfx', theme, page.locator('nc-sfx-editor'));

      await tab('Timeline').click();
      await page.locator('[data-lane]').waitFor();
      await page.waitForTimeout(200);
      await shoot(page, OUT, 'sound-timeline', theme, page.locator('nc-timeline-editor'));

      const grab = await tab('SFX').boundingBox();
      if (grab) {
        await page.mouse.move(grab.x + 20, grab.y + grab.height / 2);
        await page.mouse.down();
        await page.mouse.move(grab.x + 300, grab.y + 400, { steps: 12 });
        const lane = page.locator('nc-dock-workspace').first();
        const box = await lane.boundingBox();
        if (box) {
          await page.mouse.move(box.x + box.width / 2 - 52, box.y + box.height / 2, { steps: 12 });
        }
        await page.waitForTimeout(200);
        await shoot(page, OUT, 'sound-dock', theme);
        await page.keyboard.press('Escape');
        await page.mouse.move(0, 0);
        await page.mouse.up();
        await page.getByRole('button', { name: 'Base view' }).click();
      }

      await tab('Patterns').click();
      await page.getByRole('button', { name: 'Add instrument' }).first().click();
      const dialog = page.getByRole('dialog', { name: 'New instrument' });
      await shoot(page, OUT, 'sound-new-instrument', theme, dialog);
      await dialog.getByRole('button', { name: 'From a preset' }).click();
      await dialog.getByRole('button', { name: 'Drums', exact: true }).click();
      await dialog.getByRole('radio', { name: 'Kick' }).click();
      await shoot(page, OUT, 'sound-presets', theme, dialog);
      await page.keyboard.press('Escape');
    });

    test('net', async ({ page }) => {
      await page.goto(editorUrl('net'));
      const declare = async (parent: string | null, key: string): Promise<void> => {
        if (parent === null) {
          await page.getByRole('button', { name: 'Path', exact: true }).click();
        } else {
          await page
            .locator(`tr:has(td[title="${parent}"])`)
            .getByRole('button', { name: 'Add child node' })
            .click();
        }
        await page.getByPlaceholder('key').fill(key);
        await page.keyboard.press('Enter');
      };
      await declare(null, 'players');
      await declare('players', 'score');
      await declare(null, 'winner');
      // players gets a rule of its own, read but not written, which score then inherits.
      await page
        .locator('tr:has(td[title="players"])')
        .getByRole('checkbox', { name: 'Clients can write this path' })
        .click();
      await page.waitForTimeout(500);
      await shoot(page, OUT, 'net', theme);
      await shoot(page, OUT, 'net-state', theme, page.locator('nc-net-tab-page section').first());
      await shoot(page, OUT, 'net-session', theme, page.locator('nc-panel-column').first());
      await page.locator('nc-panel-column').getByRole('button', { name: 'Debug' }).click();
      await shoot(page, OUT, 'net-rig', theme, page.locator('nc-panel-column nc-disclosure'));
    });

    test('game', async ({ page }) => {
      // A history worth showing: the mock's empty lists would picture the panel with nothing in it.
      await page.route(projectRoute('versions'), (route) =>
        route.fulfill({
          json: {
            versions: [
              { name: 'save-3', date: '2026-09-19T09:40:00.000Z' },
              { name: 'save-2', date: '2026-09-18T17:12:00.000Z' },
              { name: 'save-1', date: '2026-09-12T08:05:00.000Z' },
            ],
          },
        }),
      );
      await page.route(projectRoute('checkpoints'), (route) =>
        route.fulfill({
          json: [
            { name: 'v2 double jump', date: '2026-09-18T16:00:00.000Z' },
            { name: 'v1 first level', date: '2026-09-11T10:30:00.000Z' },
          ],
        }),
      );
      await page.goto(editorUrl('game'));
      await page.getByRole('textbox', { name: 'Name' }).waitFor();
      await playAndGrabCover(page, theme);
      await shoot(page, OUT, 'game', theme);
      await page.locator('nc-versions-popover').getByRole('button', { name: 'Platformer' }).click();
      const panel = page.locator('nc-popover-panel');
      await shoot(page, OUT, 'game-versions', theme, panel);
      await panel.getByRole('button', { name: 'Save a version' }).click();
      await shoot(
        page,
        OUT,
        'game-save-version',
        theme,
        page.getByRole('dialog', { name: 'Save a version' }),
      );
      await page.keyboard.press('Escape');
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Share' }).click();
      await shoot(page, OUT, 'game-share', theme, page.getByRole('dialog'));
      await page.keyboard.press('Escape');
      await page.locator('header').getByRole('button', { name: 'Publish' }).click();
      await shoot(page, OUT, 'game-publish', theme, page.getByRole('dialog'));
      await page.keyboard.press('Escape');
    });

    test('game: the clip while it records, the disk and the inputs', async ({ page }) => {
      await page.goto(editorUrl('game'));
      await page.getByRole('textbox', { name: 'Name' }).waitFor();
      await playAndGrabCover(page);
      const clip = page.getByRole('region', { name: 'Clip' });
      await clip.getByRole('button', { name: 'Record' }).click();
      await clip.getByRole('button', { name: 'Stop' }).waitFor();
      await page.waitForTimeout(2000);
      await shoot(page, OUT, 'game-clip', theme);
      await clip.getByRole('button', { name: 'Stop' }).click();

      await page.getByRole('tab', { name: 'Disk' }).click();
      await page.locator('nc-game-disk-bench').waitFor();
      await page.waitForTimeout(500);
      await shoot(page, OUT, 'game-disk', theme);

      await page.getByRole('tab', { name: /^Inputs/ }).click();
      const actions = page.locator('nc-game-inputs');
      await actions.locator('button[aria-expanded]').first().click();
      await page.waitForTimeout(300);
      await shoot(page, OUT, 'game-inputs', theme);
    });

    test('how to play, on the page of a game', async ({ page }) => {
      await page.route(`**/projects/releases/${release.id}`, answer(200, release));
      await page.route(`**/projects/releases/${release.id}/content-url`, (route) =>
        route.fulfill({ json: { signedUrl: 'http://localhost:3001/e2e/game.bin' } }),
      );
      await page.route('**/e2e/game.bin', (route) =>
        route.fulfill({
          status: 200,
          body: readFileSync(CONTENT_FILE),
          contentType: 'application/octet-stream',
        }),
      );
      await page.goto(PLAY);
      const howToPlay = page.locator('nc-how-to-play');
      await howToPlay.getByRole('table').first().waitFor();
      await page.waitForTimeout(300);
      await shoot(page, OUT, 'how-to-play', theme, howToPlay);
    });

    test('the floating viewer', async ({ page }) => {
      await page.goto(editorUrl('code'));
      await page.getByRole('tab', { name: 'main', exact: true }).waitFor();
      await page.getByRole('button', { name: 'Play' }).first().click();
      await page.getByRole('button', { name: 'Pop the viewer out' }).click();
      await page.locator('nc-rail').getByRole('button', { name: 'Map' }).click();
      await page.getByRole('img', { name: 'Map canvas' }).waitFor();
      await page.waitForTimeout(600);
      await shoot(page, OUT, 'viewer-floating', theme);
    });

    test('settings: controls', async ({ page }) => {
      await setGamepads(page, [
        { id: 'Xbox Wireless Controller', held: [0, 5], axes: [0.9, -0.8, 0, 0] },
        { id: 'DualSense Wireless Controller', held: [14] },
      ]);
      await page.goto('/settings/controls');
      await page.locator('nc-controls nc-pad-art').first().waitFor();
      await page.waitForTimeout(300);
      await shoot(page, OUT, 'settings-controls', theme, page.locator('nc-controls'));
    });
  });
}
