import type { Locator, Page, Request } from '@playwright/test';
import * as Y from 'yjs';

import { uuidOf } from '../../packages/api-client/testing';
import { BUBBLEGUM_16 } from '../../packages/engine/src/game/defaults';
import { EditableGame } from '../../packages/engine/src/game/EditableGame';
import { editorUrl, mockEditor, projectRoute, SEED_KEY } from '../editor-mocks';
import { expect, test } from '../fixtures';
import { boxOf } from './helpers';

test.use({ viewport: { width: 1920, height: 1030 } });

/** The size the API refuses a clip past. */
const CLIP_MAX_BYTES = 4 * 1024 * 1024;

/** A game that draws something moving, so a recording of it has frames that differ. */
const MOVING_GAME = [
  'local t = 0',
  'function _update()',
  '  t = t + 1',
  '  if input.pressed("jump") then print("jumped") end',
  '  if input.pressed("a") then print("pressed a") end',
  'end',
  'function _draw()',
  '  gfx.clear(1)',
  '  gfx.fill_rect((t * 3) % 320, 80, 24, 24, 9)',
  'end',
].join('\n');

/** The chip in the header, named for the game: a preset of the Inputs tab has the same name. */
const versionsChip = (page: Page): Locator =>
  page.locator('nc-versions-popover').getByRole('button', { name: 'Platformer' });

const sidebar = (page: Page): Locator => page.locator('nc-game-publishing');

/** The rows of the Inputs table that are actions, by the name the code reads each by. */
const actionNames = (page: Page): Promise<string[]> =>
  page.locator('tr[data-action] small').allTextContents();

const actionRow = (page: Page, name: string): Locator =>
  page.locator('tr[data-action]').filter({ has: page.locator('small', { hasText: name }) });

/** The file a form posted, cut out of the multipart body around it. */
function postedFile(request: Request): { type: string; bytes: Buffer } {
  const body = request.postDataBuffer() ?? Buffer.alloc(0);
  const head = body.indexOf('\r\n\r\n');
  const boundary = body.subarray(0, body.indexOf('\r\n'));
  return {
    type: /content-type:\s*([^\r\n]+)/i.exec(body.subarray(0, head).toString())?.[1] ?? '',
    bytes: body.subarray(head + 4, body.lastIndexOf(boundary) - 2),
  };
}

/** What a cover and a clip are framed to: the disk's 5:4, at twice a cut of the game screen. */
const COVER_SIZE = { width: 450, height: 360 };

const MEDIA = new URL('./media/', import.meta.url).pathname;

/** The size a PNG states in its IHDR. */
const pngSize = (bytes: Buffer | undefined): { width: number; height: number } | null =>
  bytes ? { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) } : null;

/** Answers the cover's upload, keeping what was sent, or refusing it with what is given. */
async function routeCovers(
  page: Page,
  refusal?: { status: number; json: object },
): Promise<{ type: string; bytes: Buffer }[]> {
  const covers: { type: string; bytes: Buffer }[] = [];
  await page.route(projectRoute('image'), (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ status: 204, body: '' });
    }
    covers.push(postedFile(route.request()));
    return refusal
      ? route.fulfill(refusal)
      : route.fulfill({ status: 201, json: { message: 'ok', id: uuidOf(1) } });
  });
  return covers;
}

async function seedGame(page: Page): Promise<void> {
  await page.addInitScript(
    ([key, code]) => {
      sessionStorage.setItem(key, JSON.stringify({ name: 'Platformer', code }));
    },
    [SEED_KEY, MOVING_GAME] as const,
  );
}

/** The frame the editor's one runtime has reached. */
const frameOf = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const { ng } = window as unknown as { ng: { getComponent(el: Element): unknown } };
    const screen = document.querySelector('nc-game-screen');
    const view = screen && (ng.getComponent(screen) as { host: { frame(): number } } | null);
    return view ? view.host.frame() : -1;
  });

/** A gamepad that holds whatever button of the standard mapping the page is told to. */
async function plugTestPad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const held = new Set<number>();
    (window as unknown as { holdPadButton(button: number | null): void }).holdPadButton = (
      button,
    ) => {
      held.clear();
      if (button !== null) {
        held.add(button);
      }
    };
    navigator.getGamepads = () => [
      {
        id: 'Test pad',
        index: 0,
        connected: true,
        mapping: 'standard',
        axes: [0, 0, 0, 0],
        buttons: Array.from({ length: 16 }, (_, i) => ({
          pressed: held.has(i),
          touched: held.has(i),
          value: held.has(i) ? 1 : 0,
        })),
      } as unknown as Gamepad,
    ];
  });
}

const holdPadButton = (page: Page, button: number | null): Promise<void> =>
  page.evaluate((held) => {
    (window as unknown as { holdPadButton(button: number | null): void }).holdPadButton(held);
  }, button);

/** Button 5 of the standard mapping: the right bumper. */
const RIGHT_BUMPER = 5;

async function openInputs(page: Page): Promise<void> {
  await page.goto(editorUrl('game'));
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await expect(page.locator('tr[data-action]')).toHaveCount(9);
}

test.beforeEach(async ({ page }) => {
  await mockEditor(page);
});

test('a project that would not open is the title of the page', async ({ page }) => {
  await page.route(projectRoute(), (route) => route.fulfill({ status: 500, json: {} }));
  await page.goto(editorUrl('game'));

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('This project would not open');
});

test('GAME tab binds the project meta, in three tabs beside the Publishing sidebar', async ({
  page,
}) => {
  await page.goto(editorUrl('game'));
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Platformer');
  await expect(page).toHaveTitle('Platformer, Game — Naucto');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Platformer');
  await expect(page.getByRole('heading', { level: 2, name: 'Game', exact: true })).toBeAttached();
  await expect(page.getByText('10 of 25')).toBeVisible();
  await expect(sidebar(page).getByText('Forked from')).toBeVisible();
  await expect(sidebar(page).getByRole('list', { name: 'In session' })).toContainText('alexis');
  // The save state is the versions chip's and the CODE tab's to say, not this bar's.
  await expect(page.getByText('last saved')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/v-editor-game.png' });

  const tabs = page.getByRole('tablist', { name: 'Game' });
  await expect(tabs.getByRole('tab')).toHaveText([/Details/, /Disk/, /Inputs\s*9/]);
  await tabs.getByRole('tab', { name: 'Disk' }).click();
  await expect(page.getByRole('group', { name: 'Finish' }).getByRole('button')).toHaveCount(8);
  await tabs.getByRole('tab', { name: 'Inputs' }).click();
  await expect(page.locator('tr[data-action]')).toHaveCount(9);
  await tabs.getByRole('tab', { name: 'Details' }).click();
  await expect(page.getByRole('textbox', { name: 'Summary' })).toBeVisible();
});

/**
 * The screen heads the sidebar and Publishing starts under it: the game lent to this tab is not
 * one of the Publishing sections, so no part of it, transport included, lies inside that panel.
 */
for (const width of [1920, 1440]) {
  test(`the game screen stands above the Publishing panel, at ${String(width)} wide`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(editorUrl('game'));
    const screen = await boxOf(sidebar(page).locator('nc-game-screen'));
    const panel = await boxOf(sidebar(page).locator('nc-panel-column'));
    expect(screen.height).toBeGreaterThan(0);
    expect(screen.y + screen.height).toBeLessThanOrEqual(panel.y);
  });
}

/**
 * One screen for the whole editor: the game started in CODE is the one the sidebar shows, still on
 * the frame it had reached, and it is that game's frame the cover is grabbed from.
 */
test('the sidebar shows the game the other tabs run, and the cover is grabbed from it', async ({
  page,
}) => {
  await seedGame(page);
  const covers: { type: string; bytes: Buffer }[] = [];
  await page.route(projectRoute('image'), (route) => {
    if (route.request().method() !== 'POST') {
      return route.fulfill({ status: 204, body: '' });
    }
    covers.push(postedFile(route.request()));
    return route.fulfill({ status: 201, json: { url: '/img/logo.svg' } });
  });

  await page.goto(editorUrl('code'));
  await page.getByRole('tab', { name: 'main', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Play' }).first().click();
  await expect.poll(() => frameOf(page)).toBeGreaterThan(5);
  const reached = await frameOf(page);

  await page.locator('nc-rail').getByRole('button', { name: 'Game' }).click();
  await expect(sidebar(page).locator('nc-game-screen canvas')).toBeVisible();
  await expect(page.locator('nc-game-screen')).toHaveCount(1);
  await expect.poll(() => frameOf(page)).toBeGreaterThan(reached);
  await expect(sidebar(page).getByRole('button', { name: 'Pause' })).toBeVisible();

  await page.getByRole('button', { name: 'Grab frame' }).click();
  const framing = page.getByRole('dialog', { name: 'Frame the cover' });
  await framing.getByRole('button', { name: 'Save cover' }).click();
  await expect(page.getByText('Cover updated')).toBeVisible();
  expect(covers.map((cover) => cover.type)).toEqual(['image/png']);
  expect(pngSize(covers[0]?.bytes)).toEqual(COVER_SIZE);

  // Back in CODE the screen is the console column's again, and the game has not restarted.
  const leaving = await frameOf(page);
  await page.locator('nc-rail').getByRole('button', { name: 'Code' }).click();
  await expect(page.locator('nc-console-column nc-game-screen canvas')).toBeVisible();
  await expect(page).toHaveTitle('Platformer, Code — Naucto');
  await expect(page.locator('nc-game-screen')).toHaveCount(1);
  await expect.poll(() => frameOf(page)).toBeGreaterThan(leaving);
});

/** The preview of the GAME tab is the same screen: it says what the game is, and lets Tab out. */
test('the GAME tab preview describes the game and lets the keyboard leave it', async ({ page }) => {
  await page.goto(editorUrl('game'));
  const canvas = sidebar(page).getByRole('application', { name: /Game screen/ });
  await expect(canvas).toHaveAccessibleDescription(
    /^Platformer\. A tiny run-and-jump built as a tutorial\. Shift\+Tab leaves/,
  );

  await sidebar(page).getByRole('button', { name: 'Play' }).first().click();
  await expect(canvas).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(canvas).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(canvas).not.toBeFocused();
});

test('a clip is recorded from the running game, played back, and deleted', async ({ page }) => {
  await seedGame(page);
  const stored = await mockEditor(page);
  const clips: { type: string; bytes: Buffer }[] = [];
  let removed = 0;
  await page.route(projectRoute('clip'), (route) => {
    if (route.request().method() === 'DELETE') {
      removed += 1;
      stored.clipUrl = null;
      return route.fulfill({ status: 204, body: '' });
    }
    clips.push(postedFile(route.request()));
    stored.clipUrl = '/clips/7.webm';
    return route.fulfill({ status: 201, json: { clipUrl: stored.clipUrl } });
  });
  await page.route('**/clips/7.webm', (route) =>
    route.fulfill({ body: clips.at(-1)?.bytes ?? Buffer.alloc(0), contentType: 'video/webm' }),
  );

  await page.goto(editorUrl('game'));
  const block = page.getByRole('region', { name: 'Clip' });
  await expect(block.getByText('No clip yet')).toBeVisible();

  // Nothing runs yet, and a canvas nobody draws to has nothing to record.
  await block.getByRole('button', { name: 'Record' }).click();
  await expect(block.getByRole('alert')).toContainText('The game is not running');

  await sidebar(page).getByRole('button', { name: 'Play' }).first().click();
  await block.getByRole('button', { name: 'Record' }).click();
  await expect(block.getByRole('alert')).toHaveCount(0);
  await expect(sidebar(page).getByRole('status')).toContainText('Rec');
  await expect(block.getByRole('timer')).toContainText('of 0:25');
  await expect(block.getByRole('timer')).toContainText('0:02', { timeout: 10_000 });
  await block.getByRole('button', { name: 'Stop' }).click();

  await expect.poll(() => clips.at(-1)?.type).toBe('video/webm');
  const sent = clips.at(-1)?.bytes ?? Buffer.alloc(0);
  expect(sent.length).toBeGreaterThan(1000);
  expect(sent.length).toBeLessThan(CLIP_MAX_BYTES);
  // WebM opens on the EBML magic number: what was sent is a video, not a blob given its name.
  expect(sent.subarray(0, 4).toString('hex')).toBe('1a45dfa3');

  const preview = block.getByLabel('The clip, playing in a loop');
  await expect(preview).toHaveAttribute('src', '/clips/7.webm');
  await expect(preview).toHaveJSProperty('muted', true);
  await expect(preview).toHaveJSProperty('loop', true);
  // A 225-pixel window of the screen at twice its size, nearest neighbour, so pixel art stays crisp.
  await expect
    .poll(() => preview.evaluate((video: HTMLVideoElement) => video.videoWidth))
    .toBe(COVER_SIZE.width);
  await expect(block.getByText(/^\d+(\.\d+)? KB$/)).toBeVisible();
  await expect(sidebar(page).getByRole('status')).toHaveCount(0);

  await block.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(block.getByText('No clip yet')).toBeVisible();
  expect(removed).toBe(1);
});

test('a paused game cannot be recorded, and a refused clip is said in the block', async ({
  page,
}) => {
  await seedGame(page);
  await page.route(projectRoute('clip'), (route) =>
    route.fulfill({ status: 413, json: { message: 'Payload too large' } }),
  );
  await page.goto(editorUrl('game'));
  const block = page.getByRole('region', { name: 'Clip' });
  await sidebar(page).getByRole('button', { name: 'Play' }).first().click();
  await sidebar(page).getByRole('button', { name: 'Pause' }).click();
  await block.getByRole('button', { name: 'Record' }).click();
  await expect(block.getByRole('alert')).toContainText('The game is paused');

  await sidebar(page).getByRole('button', { name: 'Play' }).click();
  await block.getByRole('button', { name: 'Record' }).click();
  await expect(block.getByRole('timer')).toContainText('0:01', { timeout: 10_000 });
  // Pausing the game ends the recording, as STOP does: what was captured is the clip.
  await sidebar(page).getByRole('button', { name: 'Pause' }).click();
  await expect(block.getByRole('alert')).toContainText('over 4 MB');
  await expect(block.getByText('No clip yet')).toBeVisible();
});

test('a portrait is framed to the disk, its window moved down, and kept as the cover', async ({
  page,
}) => {
  const covers = await routeCovers(page);
  await page.goto(editorUrl('game'));
  const block = page.getByRole('region', { name: 'Cover' });
  await expect(block.getByText('No cover yet')).toBeVisible();

  await block.locator('input[type=file]').setInputFiles(`${MEDIA}portrait.png`);
  const framing = page.getByRole('dialog', { name: 'Frame the cover' });
  const window = framing.getByRole('application', { name: /The part a disk shows/ });
  const stage = framing.locator('nc-crop-stage');
  // Where the window stands in the stage, which the dialog's entrance does not move.
  const offset = async (): Promise<{ x: number; y: number }> => {
    const [kept, whole] = await Promise.all([boxOf(window), boxOf(stage)]);
    return { x: kept.x - whole.x, y: kept.y - whole.y };
  };
  const before = await offset();
  await window.focus();
  await page.keyboard.press('Shift+ArrowDown');
  await page.keyboard.press('Shift+ArrowDown');
  const after = await offset();
  expect(after.y).toBeGreaterThan(before.y);
  expect(after.x).toBeCloseTo(before.x);
  // The disk beside it shows the cut as the window moves.
  await expect(framing.locator('nc-floppy img')).toHaveAttribute('src', /^blob:/);

  await framing.getByRole('button', { name: 'Save cover' }).click();
  await expect(page.getByText('Cover updated')).toBeVisible();
  expect(covers.map((cover) => cover.type)).toEqual(['image/png']);
  expect(pngSize(covers[0]?.bytes)).toEqual(COVER_SIZE);
  await expect(framing).toHaveCount(0);
});

test('a framing cancelled keeps nothing, and a refused cover is said in the block', async ({
  page,
}) => {
  const covers = await routeCovers(page, {
    status: 422,
    json: { statusCode: 422, code: 'COVER_SHAPE', message: 'Not 5:4', width: 320, height: 180 },
  });
  await page.goto(editorUrl('game'));
  const block = page.getByRole('region', { name: 'Cover' });
  const input = block.locator('input[type=file]');

  await input.setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hi'),
  });
  await expect(block.getByRole('alert')).toContainText('That file is not a picture');
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await input.setInputFiles(`${MEDIA}portrait.png`);
  await expect(block.getByRole('alert')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  expect(covers).toHaveLength(0);

  await input.setInputFiles(`${MEDIA}portrait.png`);
  await page.getByRole('dialog').getByRole('button', { name: 'Save cover' }).click();
  await expect(block.getByRole('alert')).toContainText('did not take the cover as it was framed');
  expect(covers).toHaveLength(1);
});

test('a cover the server could not answer about can be saved again', async ({ page }) => {
  const covers = await routeCovers(page, { status: 503, json: { message: 'Unavailable' } });
  await page.goto(editorUrl('game'));
  const block = page.getByRole('region', { name: 'Cover' });

  await block.locator('input[type=file]').setInputFiles(`${MEDIA}portrait.png`);
  await page.getByRole('dialog').getByRole('button', { name: 'Save cover' }).click();
  await expect(page.getByText('The cover could not be saved. Try again.')).toBeVisible();
  await expect(block.getByRole('alert')).toHaveCount(0);
  expect(covers).toHaveLength(1);
});

test('a video brought in is framed in real time and kept as the clip', async ({ page }) => {
  const stored = await mockEditor(page);
  const clips: { type: string; bytes: Buffer }[] = [];
  await page.route(projectRoute('clip'), (route) => {
    clips.push(postedFile(route.request()));
    stored.clipUrl = '/clips/8.webm';
    return route.fulfill({ status: 201, json: { clipUrl: stored.clipUrl } });
  });
  await page.route('**/clips/8.webm', (route) =>
    route.fulfill({ body: clips.at(-1)?.bytes ?? Buffer.alloc(0), contentType: 'video/webm' }),
  );
  await page.goto(editorUrl('game'));
  const block = page.getByRole('region', { name: 'Clip' });

  await block.locator('input[type=file]').setInputFiles({
    name: 'notes.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('hi'),
  });
  await expect(block.getByRole('alert')).toContainText('cannot read that video');

  await block.locator('input[type=file]').setInputFiles(`${MEDIA}short.webm`);
  const framing = page.getByRole('dialog', { name: 'Frame the clip' });
  // Three seconds run shorter than a clip: there is no stretch to choose, and all of it loops.
  await expect(framing.getByText('Starts at')).toHaveCount(0);
  await expect(framing.locator('video')).toHaveJSProperty('loop', true);
  await framing.getByRole('button', { name: 'Frame and save' }).click();

  await expect(block.getByText('Framing')).toBeVisible();
  await expect(block.getByRole('progressbar')).toBeVisible();
  await expect(block.getByText('of 0:03')).toBeVisible();
  await expect.poll(() => clips.at(-1)?.type, { timeout: 15_000 }).toBe('video/webm');
  expect(clips[0]?.bytes.subarray(0, 4).toString('hex')).toBe('1a45dfa3');

  const preview = block.getByLabel('The clip, playing in a loop');
  await expect(preview).toHaveAttribute('src', '/clips/8.webm');
  await expect
    .poll(() =>
      preview.evaluate((video: HTMLVideoElement) => [video.videoWidth, video.videoHeight]),
    )
    .toEqual([COVER_SIZE.width, COVER_SIZE.height]);
});

test('a video longer than a clip is given where its clip starts', async ({ page }) => {
  let posted = 0;
  await page.route(projectRoute('clip'), (route) => {
    posted += 1;
    return route.fulfill({ status: 201, json: { clipUrl: null } });
  });
  await page.goto(editorUrl('game'));
  const block = page.getByRole('region', { name: 'Clip' });

  await block.locator('input[type=file]').setInputFiles(`${MEDIA}long.webm`);
  const framing = page.getByRole('dialog', { name: 'Frame the clip' });
  const startsAt = framing.getByRole('slider', { name: 'Starts at' });
  await expect(startsAt).toHaveAttribute('max', '5');
  await expect(framing.getByText('of 0:30')).toBeVisible();
  await startsAt.fill('5');
  await expect(framing.getByText('0:05', { exact: true })).toBeVisible();

  await framing.getByRole('button', { name: 'Cancel' }).click();
  await expect(framing).toHaveCount(0);
  expect(posted).toBe(0);

  // Framed for real, it runs 25 seconds: cancelled partway, nothing of it is sent.
  await block.locator('input[type=file]').setInputFiles(`${MEDIA}long.webm`);
  await framing.getByRole('button', { name: 'Frame and save' }).click();
  await expect(block.getByRole('progressbar')).toBeVisible();
  await block.getByRole('button', { name: 'Cancel' }).click();
  await expect(block.getByText('No clip yet')).toBeVisible();
  await expect(block.getByRole('button', { name: 'Record' })).toBeEnabled();
  expect(posted).toBe(0);
});

test('a video that stops decoding partway ends its framing and says so', async ({ page }) => {
  // The unseen copy the import plays fails a moment in, as a file corrupt past its header does.
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
      const started = play.call(this);
      if (!this.isConnected) {
        setTimeout(() => this.dispatchEvent(new Event('error')), 500);
      }
      return started;
    };
  });
  let posted = 0;
  await page.route(projectRoute('clip'), (route) => {
    posted += 1;
    return route.fulfill({ status: 201, json: { clipUrl: null } });
  });
  await page.goto(editorUrl('game'));
  const block = page.getByRole('region', { name: 'Clip' });

  await block.locator('input[type=file]').setInputFiles(`${MEDIA}long.webm`);
  await page
    .getByRole('dialog', { name: 'Frame the clip' })
    .getByRole('button', { name: 'Frame and save' })
    .click();
  await expect(block.getByRole('alert')).toContainText('cannot read that video');
  await expect(block.getByText('No clip yet')).toBeVisible();
  expect(posted).toBe(0);
});

test('a disk style is picked live, kept by the server, and taken back to automatic', async ({
  page,
}) => {
  const stored = await mockEditor(page);
  const sent: unknown[] = [];
  await page.route(projectRoute('disk'), (route) => {
    const { disk } = route.request().postDataJSON() as { disk: Record<string, string> | null };
    sent.push(disk);
    stored.disk = disk;
    return route.fulfill({ json: { disk } });
  });

  await page.goto(editorUrl('game'));
  await page.getByRole('tab', { name: 'Disk' }).click();
  const finishes = page.getByRole('group', { name: 'Finish' });
  // The colours offered are the game's own palette, which a new game takes from the console.
  const palette = page.getByRole('button', { name: /^Body colour \d+$/ });
  await expect(palette).toHaveCount(16);
  await expect(page.getByRole('button', { name: 'Back to automatic' })).toBeDisabled();

  await palette.nth(3).click();
  await finishes.getByRole('button', { name: 'Stripes' }).click();
  await expect.poll(() => sent.at(-1)).toEqual({ color: BUBBLEGUM_16[3], finish: 'stripes' });
  // Two picks in quick succession are one request: the first never left.
  expect(sent).toHaveLength(1);
  await expect(finishes.getByRole('button', { name: 'Stripes' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(palette.nth(3)).toHaveAttribute('aria-pressed', 'true');

  await finishes.getByRole('button', { name: 'Gradient' }).click();
  await page
    .getByRole('button', { name: /^Second colour \d+$/ })
    .nth(9)
    .click();
  await page
    .getByRole('group', { name: 'Direction' })
    .getByRole('button', { name: 'Down' })
    .click();
  await expect
    .poll(() => sent.at(-1))
    .toEqual({
      color: BUBBLEGUM_16[3],
      finish: 'gradient',
      color2: BUBBLEGUM_16[9],
      gradDir: 'v',
    });

  await page.getByRole('button', { name: 'Back to automatic' }).click();
  await expect.poll(() => sent.at(-1)).toBeNull();
  await expect(finishes.getByRole('button', { name: 'Solid' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('a refused disk style goes back to the one before, and a colour the palette lost is kept', async ({
  page,
}) => {
  const stored = await mockEditor(page);
  stored.disk = { color: '#123456', finish: 'dots' };
  await page.route(projectRoute('disk'), (route) =>
    route.fulfill({ status: 400, json: { message: 'Bad Request' } }),
  );

  await page.goto(editorUrl('game'));
  await page.getByRole('tab', { name: 'Disk' }).click();
  // Seventeen: the palette's sixteen, then the one the disk wears that is no longer among them.
  const palette = page.getByRole('button', { name: /^Body colour \d+$/ });
  await expect(palette).toHaveCount(17);
  await expect(palette.nth(16)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('Not in the palette any more')).toBeVisible();

  const finishes = page.getByRole('group', { name: 'Finish' });
  await finishes.getByRole('button', { name: 'Checker' }).click();
  await expect(finishes.getByRole('button', { name: 'Checker' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.getByText('Could not change the disk')).toBeVisible();
  await expect(finishes.getByRole('button', { name: 'Dots' })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

/** A saved game called Platformer whose code holds `codeBytes` beside the starter. */
function gameHolding(codeBytes: number): Buffer {
  const game = new EditableGame(new Y.Doc());
  game.seedDefaults();
  game.addFile('padding', `-- ${'x'.repeat(codeBytes)}`);
  game.doc.getText('projectName').insert(0, 'Platformer');
  game.doc.getText('shortDescription').insert(0, 'A tiny run-and-jump.');
  return Buffer.from(Y.encodeStateAsUpdate(game.doc));
}

/** What the game holds is held to 1 MB, whatever the server caps the stored document at. */
test('publishing is held to 1 MB of what the game holds', async ({ page }) => {
  await mockEditor(page, { content: gameHolding(1100 * 1024) });

  await page.goto(editorUrl('game'));
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Platformer');
  const headerPublish = page.locator('header').getByRole('button', { name: 'Publish' });
  await expect(headerPublish).toBeDisabled();
  await expect(headerPublish).toHaveAttribute(
    'title',
    'Blocked — the game is over the size ceiling',
  );
  // The chip beside the name says the size once the game nears its ceiling.
  await expect(page.locator('header').getByText(/^\s*1\.\d\d MB\s*$/)).toBeVisible();
  await versionsChip(page).click();
  const panel = page.locator('nc-popover-panel');
  await expect(panel.getByText(/1\.\d\d MB of 1\.00 MB/)).toBeVisible();
  await expect(panel.getByText(/Over by \d+ KB/)).toBeVisible();
});

/**
 * The server caps the stored document, which a game within its 1 MB can outgrow when its art is
 * painted over many times: the dialog says so in its own words, whether the limits or a refused
 * publish tell it.
 */
test('a stored document past the server cap blocks publishing with its own notice', async ({
  page,
}) => {
  await mockEditor(page, { content: gameHolding(1024), maxContentBytes: 1024 });

  await page.goto(editorUrl('game'));
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Platformer');
  const headerPublish = page.locator('header').getByRole('button', { name: 'Publish' });
  await expect(headerPublish).toBeEnabled();
  await headerPublish.click();
  const dialog = page.getByRole('dialog', { name: 'Publish' });
  await expect(dialog.getByText(/\d+ KB of 1\.00 MB/)).toBeVisible();
  await expect(dialog.getByText('Over by')).toHaveCount(0);
  await expect(dialog.getByText(/grown too large for the server to publish/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Publish', exact: true })).toBeDisabled();
});

test('a publish the server refuses as too large says the same', async ({ page }) => {
  await mockEditor(page, { content: gameHolding(1024) });
  await page.route(projectRoute('publish'), (route) =>
    route.fulfill({
      status: 413,
      json: {
        statusCode: 413,
        error: 'Payload Too Large',
        code: 'PROJECT_TOO_LARGE',
        message: 'Project content is 4200000 bytes, above the 4194304 bytes limit',
        contentBytes: 4_200_000,
        maxContentBytes: 4 * 1024 * 1024,
      },
    }),
  );

  await page.goto(editorUrl('game'));
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Platformer');
  await page.locator('header').getByRole('button', { name: 'Publish' }).click();
  const dialog = page.getByRole('dialog', { name: 'Publish' });
  const publish = dialog.getByRole('button', { name: 'Publish', exact: true });
  await expect(dialog.getByText(/grown too large/)).toHaveCount(0);
  await publish.click();
  await expect(dialog.getByText(/grown too large for the server to publish/)).toBeVisible();
  await expect(dialog.getByText(/Project content is/)).toHaveCount(0);
  await expect(publish).toBeDisabled();
});

test('an action is added, edited and removed through one dialog', async ({ page }) => {
  await openInputs(page);
  await expect(page.getByText('9 of 32')).toBeVisible();

  await page.getByRole('button', { name: 'Add action' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add action' });
  await dialog.getByRole('textbox', { name: 'Label' }).fill('Light the lamp');
  // The name in code follows the label until its author types one.
  const name = dialog.getByRole('textbox', { name: 'Name in code' });
  await expect(name).toHaveValue('light_the_lamp');
  await name.fill('Lamp!');
  await expect(dialog.getByRole('alert')).toContainText('starts with a lowercase letter');
  await expect(dialog.getByRole('button', { name: 'Add action' })).toBeDisabled();
  await name.fill('pause');
  await expect(dialog.getByRole('alert')).toContainText('Another action already has this name');
  await name.fill('lamp');
  await dialog.getByRole('textbox', { name: 'Description' }).fill('Hold near the lamp');
  await dialog.getByRole('button', { name: 'Add action' }).click();

  await expect(page.getByText('10 of 32')).toBeVisible();
  await expect(page.getByRole('tab', { name: /Inputs/ })).toContainText('10');
  expect((await actionNames(page)).at(-1)).toBe('lamp');
  // The new action stands open, ready for its first input.
  await expect(page.getByRole('button', { name: 'Plug an input' })).toBeVisible();

  await actionRow(page, 'lamp').getByRole('button', { name: 'Edit Light the lamp' }).click();
  const edit = page.getByRole('dialog', { name: 'Edit action' });
  await expect(edit.getByRole('textbox', { name: 'Description' })).toHaveValue(
    'Hold near the lamp',
  );
  await edit.getByRole('textbox', { name: 'Label' }).fill('Lamp');
  await edit.getByRole('textbox', { name: 'Name in code' }).fill('light');
  await expect(edit.getByText('Code that reads "lamp" is not rewritten.')).toBeVisible();
  await edit.getByRole('button', { name: 'Save' }).click();
  await expect(actionRow(page, 'light')).toContainText('Lamp');

  await actionRow(page, 'light').getByRole('button', { name: 'Edit Lamp' }).click();
  await page
    .getByRole('dialog', { name: 'Edit action' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await page
    .getByRole('dialog')
    .filter({ hasText: 'Remove Lamp?' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(page.locator('tr[data-action]')).toHaveCount(9);

  // The row removes too, behind the same question.
  await actionRow(page, 'pause').getByRole('button', { name: 'Remove Pause' }).click();
  await page
    .getByRole('dialog')
    .filter({ hasText: 'Remove Pause?' })
    .getByRole('button', { name: 'Remove' })
    .click();
  await expect(page.getByText('8 of 32')).toBeVisible();
});

test('actions are reordered by dragging a row and from the keyboard', async ({ page }) => {
  await openInputs(page);
  expect((await actionNames(page)).slice(0, 4)).toEqual(['left', 'right', 'up', 'down']);

  // Dragged by the cell that holds no control of its own.
  await actionRow(page, 'left')
    .getByRole('cell')
    .first()
    .dragTo(actionRow(page, 'up').getByRole('cell').first());
  await expect
    .poll(async () => (await actionNames(page)).slice(0, 4))
    .toEqual(['right', 'up', 'left', 'down']);

  const row = actionRow(page, 'left').getByRole('button', { name: /^Left/ });
  await row.focus();
  await page.keyboard.press('Alt+ArrowUp');
  await expect
    .poll(async () => (await actionNames(page)).slice(0, 4))
    .toEqual(['right', 'left', 'up', 'down']);
  // The focus moved with the row, so the next press moves the same action.
  await expect(row).toBeFocused();
  await page.keyboard.press('Alt+ArrowDown');
  await page.keyboard.press('Alt+ArrowDown');
  await expect
    .poll(async () => (await actionNames(page)).slice(0, 4))
    .toEqual(['right', 'up', 'down', 'left']);
});

test('an input is plugged by a key and by a gamepad button, and a key changes player', async ({
  page,
}) => {
  await plugTestPad(page);
  await openInputs(page);
  await actionRow(page, 'pause')
    .getByRole('button', { name: /^Pause/ })
    .click();
  const inputs = page.locator('tbody tr').filter({ has: page.locator('nc-input-cap') });
  await expect(inputs).toHaveCount(4);

  await page.getByRole('button', { name: 'Plug an input' }).click();
  await expect(page.getByRole('status')).toHaveText('Press a key or a gamepad button');
  await page.keyboard.press('Escape');
  // The focus comes back to where the capture was started from.
  await expect(page.getByRole('button', { name: 'Plug an input' })).toBeFocused();
  await expect(inputs).toHaveCount(4);

  await page.getByRole('button', { name: 'Plug an input' }).click();
  await page.keyboard.press('g');
  await expect(inputs).toHaveCount(5);
  // A key lands on the first player's keyboard, which the row lets its author change.
  const plugged = inputs.last();
  await expect(plugged).toContainText('g');
  await expect(plugged).toContainText('Keyboard');
  await plugged.getByRole('button', { name: 'Player 1, switch to player 2' }).click();
  await expect(
    inputs.last().getByRole('button', { name: 'Player 2, switch to player 1' }),
  ).toBeVisible();

  await page.getByRole('button', { name: 'Plug an input' }).click();
  await holdPadButton(page, RIGHT_BUMPER);
  await expect(inputs).toHaveCount(6);
  await expect(inputs.last()).toContainText('RB');
  await expect(inputs.last()).toContainText('Gamepad');
  await holdPadButton(page, null);

  await inputs.last().getByRole('button', { name: 'Unplug' }).click();
  await expect(inputs).toHaveCount(5);
});

test('an input another action holds is moved, kept on both, or left alone', async ({ page }) => {
  await openInputs(page);
  const open = (name: string, label: RegExp): Promise<void> =>
    actionRow(page, name).getByRole('button', { name: label }).click();
  const inputs = page.locator('tbody tr').filter({ has: page.locator('nc-input-cap') });
  const clash = page.getByRole('group', { name: 'Already plugged into Left' });

  await open('a', /^A a/);
  await expect(inputs).toHaveCount(4);
  await page.getByRole('button', { name: 'Plug an input' }).click();
  await page.keyboard.press('ArrowLeft');
  await expect(clash).toBeVisible();
  await clash.getByRole('button', { name: 'Cancel' }).click();
  await expect(inputs).toHaveCount(4);

  await page.getByRole('button', { name: 'Plug an input' }).click();
  await page.keyboard.press('ArrowLeft');
  await clash.getByRole('button', { name: 'Keep on both' }).click();
  await expect(inputs).toHaveCount(5);
  await open('left', /^Left/);
  await expect(inputs).toHaveCount(6);

  await open('b', /^B b/);
  await expect(inputs).toHaveCount(4);
  await page.getByRole('button', { name: 'Plug an input' }).click();
  await page.keyboard.press('ArrowLeft');
  await page
    .getByRole('group', { name: 'Already plugged into Left and A' })
    .getByRole('button', { name: 'Move it here' })
    .click();
  await expect(inputs).toHaveCount(5);
  await open('left', /^Left/);
  await expect(inputs).toHaveCount(5);
});

/**
 * The actions live in the document, not in the tab: leaving for CODE tears the page down, and the
 * preset is still applied on the way back. Asserted in one page load because the mock holds the
 * document in the page only.
 */
test('a preset replaces the actions in the document, behind a confirmation', async ({ page }) => {
  await openInputs(page);
  await page.getByRole('button', { name: 'Presets' }).click();
  const presets = page.getByRole('region', { name: 'Presets' });
  await expect(presets.getByRole('button')).toHaveCount(4);
  await presets.getByRole('button', { name: /^Platformer/ }).click();
  const confirm = page.getByRole('dialog');
  await expect(confirm).toContainText('Replace every action with Platformer?');
  await expect(confirm).toContainText('The code is not rewritten');
  await confirm.getByRole('button', { name: 'Replace the actions' }).click();
  await expect(page.locator('tr[data-action]')).toHaveCount(7);
  expect(await actionNames(page)).toContain('jump');

  await page.locator('nc-rail').getByRole('button', { name: 'Code' }).click();
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.locator('nc-rail').getByRole('button', { name: 'Game' }).click();
  await expect(page.getByRole('tab', { name: /Inputs/ })).toContainText('7');
});

/**
 * The game is started before the preset is applied and never restarted: it reads the new actions
 * because the engine follows the document, not because it loaded them.
 */
test('a preset applied in the GAME tab is what the running game reads', async ({ page }) => {
  await seedGame(page);
  await page.goto(editorUrl('code'));
  await page.getByRole('tab', { name: 'main', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Play' }).first().click();
  // A key is read at the next step, so it is held for longer than one.
  const tapSpace = async (): Promise<void> => {
    await page.locator('nc-game-screen canvas').first().click();
    await page.keyboard.down('Space');
    await page.waitForTimeout(100);
    await page.keyboard.up('Space');
  };
  const said = (line: string): Locator => page.locator('nc-console-column').getByText(line);
  await tapSpace();
  await expect(said('pressed a')).toHaveCount(1);
  await expect(said('jumped')).toHaveCount(0);

  await page.locator('nc-rail').getByRole('button', { name: 'Game' }).click();
  await page.getByRole('tab', { name: 'Inputs' }).click();
  await page.getByRole('button', { name: 'Presets' }).click();
  await page
    .getByRole('region', { name: 'Presets' })
    .getByRole('button', { name: /^Platformer/ })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Replace the actions' }).click();
  await expect(page.locator('tr[data-action]')).toHaveCount(7);

  await page.locator('nc-rail').getByRole('button', { name: 'Code' }).click();
  await tapSpace();
  await expect(said('jumped')).toHaveCount(1);
  await expect(said('pressed a')).toHaveCount(1);
});

test('the touch pad preview draws the controls in use and names the ones it has no place for', async ({
  page,
}) => {
  await plugTestPad(page);
  await openInputs(page);
  await page.getByRole('button', { name: 'Touch pad' }).click();
  const preview = page.getByRole('region', { name: 'Touch pad' });
  await expect(preview.getByText('9 of 9')).toBeVisible();
  await expect(preview.locator('[data-nc-control]')).toHaveCount(9);

  await page.getByRole('button', { name: 'Presets' }).click();
  await page
    .getByRole('region', { name: 'Presets' })
    .getByRole('button', { name: /^Two players/ })
    .click();
  await page.getByRole('dialog').getByRole('button', { name: 'Replace the actions' }).click();
  await page.getByRole('button', { name: 'Touch pad' }).click();
  // Two players: the cross, A and Start, and nothing for B, X or Y.
  await expect(preview.getByText('6 of 9')).toBeVisible();
  await expect(preview.locator('[data-nc-control]')).toHaveCount(6);
  await expect(preview.locator('[data-nc-control="b"]')).toHaveCount(0);

  // A bumper is a control the on-screen pad does not have.
  await page.getByRole('button', { name: 'Touch pad' }).click();
  await actionRow(page, 'action')
    .getByRole('button', { name: /^Action/ })
    .click();
  await page.getByRole('button', { name: 'Plug an input' }).click();
  await holdPadButton(page, RIGHT_BUMPER);
  await expect(page.locator('tbody nc-input-cap').last()).toContainText('RB');
  await holdPadButton(page, null);
  await page.getByRole('button', { name: 'Touch pad' }).click();
  await expect(preview.getByText('RB is not on the pad')).toBeVisible();
});

test('a collaborator is shown with their picture, not their initial', async ({ page }) => {
  await page.goto(editorUrl('game'));
  await page.getByRole('button', { name: /share/i }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('img', { name: 'priax' }).locator('img')).toBeVisible();
});

test('ten collaborators scroll inside the share dialog, the creator marked and the rest removable', async ({
  page,
}) => {
  const stored = await mockEditor(page);
  const others = [
    'priax',
    'guillaume',
    'vincent',
    'louis',
    'edgar',
    'margaux',
    'pixelwitch',
    'tilemaster',
    'chiptune_kid',
  ].map((username, i) => ({ id: uuidOf(40 + i), username }));
  stored.collaborators = [stored.creator, ...others];
  const removed: unknown[] = [];
  await page.route(projectRoute('remove-collaborator'), (route) => {
    removed.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });

  await page.goto(editorUrl('game'));
  await page.getByRole('button', { name: /share/i }).first().click();
  const dialog = page.getByRole('dialog');
  const rows = dialog.locator('nc-setting-row');
  await expect(rows).toHaveCount(10);
  await expect(rows.first()).toContainText('alexis');
  await expect(rows.first()).toContainText(/creator/i);
  await expect(rows.first().getByRole('button', { name: 'Remove' })).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Remove' })).toHaveCount(9);

  // The list scrolls in its frame, so the dialog keeps its field and DONE on the screen.
  const list = rows.first().locator('..');
  expect(await list.evaluate((node) => node.scrollHeight > node.clientHeight)).toBe(true);
  const viewport = page.viewportSize();
  const done = await boxOf(dialog.getByRole('button', { name: 'Done' }));
  expect(done.y + done.height).toBeLessThanOrEqual(viewport?.height ?? 0);

  const last = rows.last();
  await last.scrollIntoViewIfNeeded();
  await last.getByRole('button', { name: 'Remove chiptune_kid' }).click();
  await expect(page.getByText('Removed chiptune_kid')).toBeVisible();
  expect(removed).toEqual([{ userId: uuidOf(48) }]);
});

/**
 * The list drops over the dialog's DONE and past its edge. A press on the person drawn over DONE
 * adds them and leaves the dialog open: the list is over the button, not under it.
 */
test('a person listed over the share dialog’s DONE is the one added', async ({ page }) => {
  const friend = { id: uuidOf(20), username: 'mira', nickname: null, since: '' };
  const people = Array.from({ length: 6 }, (_, i) => ({
    id: uuidOf(30 + i),
    username: `mike${String(i)}`,
    nickname: null,
    profileImageUrl: null,
  }));
  await page.route('**/friends', (route) => route.fulfill({ json: [friend] }));
  await page.route(`**/users/public/${friend.id}/profile`, (route) =>
    route.fulfill({ json: { data: { ...friend, profileImageUrl: '/img/logo.svg' } } }),
  );
  await page.route('**/users/public/search?*', (route) =>
    route.fulfill({ json: { data: people, total: people.length } }),
  );
  const added: unknown[] = [];
  await page.route(projectRoute('add-collaborator'), (route) => {
    added.push(route.request().postDataJSON());
    return route.fulfill({ json: {} });
  });

  await page.goto(editorUrl('game'));
  await page.getByRole('button', { name: /share/i }).first().click();
  const dialog = page.getByRole('dialog');
  const field = dialog.getByRole('combobox');
  await field.fill('mi');
  const list = page.getByRole('listbox');
  await expect(list.getByRole('option')).toHaveCount(7);
  await expect(field).toHaveAttribute('aria-controls', (await list.getAttribute('id')) ?? '');

  // A friend's row shows their picture, as a stranger's does.
  await expect(list.getByRole('option', { name: 'mira' }).locator('img')).toBeVisible();

  // The press lands on DONE's spot, somewhere a row covers it.
  const done = await boxOf(dialog.getByRole('button', { name: 'Done' }));
  let over: { name: string; y: number } | null = null;
  for (const option of await list.getByRole('option').all()) {
    const row = await boxOf(option);
    const top = Math.max(row.y, done.y);
    const bottom = Math.min(row.y + row.height, done.y + done.height);
    if (bottom - top >= 2) {
      over = {
        name: (await option.locator('nc-highlight').textContent())?.trim() ?? '',
        y: (top + bottom) / 2,
      };
      break;
    }
  }
  if (!over) {
    throw new Error('no row of the list is drawn over DONE');
  }
  await page.mouse.click(done.x + done.width / 2, over.y);

  await expect(page.getByText(`Invited ${over.name}`)).toBeVisible();
  expect(added).toEqual([{ username: over.name }]);
  await expect(dialog).toBeVisible();
});

/** Escape in the field closes the list first, and only then the dialog. */
test('Escape in the share dialog’s search closes the list, not the dialog', async ({ page }) => {
  await page.route('**/users/public/search?*', (route) =>
    route.fulfill({ json: { data: [{ id: uuidOf(30), username: 'mike' }], total: 1 } }),
  );
  await page.goto(editorUrl('game'));
  await page.getByRole('button', { name: /share/i }).first().click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('combobox')).toBeFocused();
  await dialog.getByRole('combobox').fill('mi');
  await expect(page.getByRole('option', { name: 'mike' })).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(page.getByRole('listbox')).toHaveCount(0);
  await expect(dialog).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test.describe('in a short window', () => {
  test.use({ viewport: { width: 1280, height: 560 } });

  /**
   * The list lies over the page, not inside the sidebar that scrolls its field: once the field is
   * scrolled out of the sidebar, the list is not left floating over the game screen.
   */
  test('the sidebar’s invite list goes when its field is scrolled out of view', async ({
    page,
  }) => {
    await page.route('**/users/public/search?*', (route) =>
      route.fulfill({ json: { data: [{ id: uuidOf(30), username: 'mike' }], total: 1 } }),
    );
    await page.goto(editorUrl('game'));
    const field = page.locator('nc-game-publishing').getByRole('combobox');
    await field.fill('mi');
    const option = page.getByRole('option', { name: 'mike' });
    await expect(option).toBeVisible();

    // A wheel moves the column and leaves the caret in the field, so nothing closes the list.
    const scrolled = await field.evaluate((input) => {
      let box = input.parentElement;
      while (box && !/auto|scroll/.test(getComputedStyle(box).overflowY)) {
        box = box.parentElement;
      }
      if (!box || box.scrollHeight <= box.clientHeight) {
        return false;
      }
      box.scrollTop = input.getBoundingClientRect().top > 300 ? 0 : box.scrollHeight;
      return true;
    });
    expect(scrolled).toBe(true);
    await expect(field).toBeFocused();
    await expect(field).not.toBeInViewport();
    await expect(option).toBeHidden();
  });
});

test('an autosave is deleted from the versions panel', async ({ page }) => {
  // Two of them, because the newest row is the one the game currently is and offers nothing to do
  // to itself. The beforeEach's mock answers with an empty list, so this route goes on top of it.
  let saves = [
    { name: 'save-2', date: '2026-09-11T09:00:00.000Z' },
    { name: 'save-1', date: '2026-09-11T08:00:00.000Z' },
  ];
  await page.route(projectRoute('versions'), (route) =>
    route.fulfill({ json: { versions: saves } }),
  );
  const deletes: string[] = [];
  await page.route(projectRoute('versions/*'), (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
    deletes.push(name);
    saves = saves.filter((save) => save.name !== name);
    return route.fulfill({ json: { message: 'Version deleted successfully', name } });
  });

  await page.goto(editorUrl('game'));
  const chip = versionsChip(page);
  // The chip names the newest named version, and this project has none: an autosave coming or
  // going is not something it can show, so it reads the same before and after the delete.
  await expect(chip).toContainText('draft');
  await chip.click();
  const rows = page.locator('nc-popover-panel li', { hasText: 'Autosave' });
  await expect(rows).toHaveCount(2);

  const remove = rows.nth(1).getByRole('button', { name: 'Delete this autosave' });

  // Escape and Cancel are a no: the API is not called and the row stays.
  await remove.click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Delete this version?' });
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await remove.click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(deletes).toEqual([]);
  await expect(rows).toHaveCount(2);

  await remove.click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(rows).toHaveCount(1);
  expect(deletes).toEqual(['save-1']);
  await expect(chip).toHaveText(/^\s*Platformer\s+draft\s*$/);
});

test('restoring a version asks first, and Cancel never reads it', async ({ page }) => {
  const releases = [
    { name: 'alpha', date: '2026-09-11T09:00:00.000Z' },
    { name: 'beta', date: '2026-09-11T08:00:00.000Z' },
  ];
  await page.route(projectRoute('checkpoints'), (route) =>
    route.fulfill({ json: { checkpoints: releases } }),
  );
  const reads: string[] = [];
  await page.route(projectRoute('checkpoints/*'), (route) => {
    reads.push(new URL(route.request().url()).pathname.split('/').pop() ?? '');
    return route.fulfill({ status: 404, json: { message: 'Not found' } });
  });

  await page.goto(editorUrl('game'));
  await versionsChip(page).click();
  const restore = page
    .locator('nc-popover-panel li', { hasText: 'beta' })
    .getByRole('button', { name: 'Restore this release' });
  const dialog = page.getByRole('dialog').filter({ hasText: 'Restore this version?' });

  await restore.click();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await restore.click();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect(reads).toEqual([]);

  await restore.click();
  await dialog.getByRole('button', { name: 'Restore', exact: true }).click();
  await expect.poll(() => reads).toEqual(['beta']);
});

test('a pause in the typing is what saves the game', async ({ page }) => {
  let saves = 0;
  await mockEditor(page, {
    onSave: () => {
      saves += 1;
    },
  });

  await page.goto(editorUrl('game'));
  const name = page.getByRole('textbox', { name: 'Name' });
  await expect(name).toHaveValue('Platformer');
  // Opening a session as its host writes the document out once. Waited for rather than assumed,
  // so the count below is taken with that one already through.
  await expect.poll(() => saves, { timeout: 15_000 }).toBeGreaterThan(0);
  const opened = saves;
  await name.fill('Platformer II');

  // Nothing else is done to the page: the pause is the whole trigger. The five-minute interval
  // could not have fired in the time this waits.
  await expect.poll(() => saves, { timeout: 15_000 }).toBe(opened + 1);
});

/**
 * The host's one job is the autosave. Publishing and naming a version are a click, and a click is
 * one write whoever makes it — so a collaborator in a room somebody else hosts has both buttons,
 * and naming a version writes the document out once, from that click and from nothing else.
 */
test('a collaborator who is not the host may publish and name a version', async ({ page }) => {
  let saves = 0;
  await mockEditor(page, {
    hostId: uuidOf(4),
    onSave: () => {
      saves += 1;
    },
  });
  await page.route(projectRoute('checkpoints/*'), (route) =>
    route.request().method() === 'POST'
      ? route.fulfill({ status: 201, json: { message: 'Checkpoint saved' } })
      : route.fallback(),
  );

  await page.goto(editorUrl('game'));
  const name = page.getByRole('textbox', { name: 'Name' });
  await expect(name).toHaveValue('Platformer');
  await expect(page.getByRole('button', { name: /^publish$/i })).toBeEnabled();
  // A guest opens without writing anything out, and an edit makes the state worth naming.
  expect(saves).toBe(0);
  await name.fill('Platformer II');

  await versionsChip(page).click();
  await page.locator('nc-popover-panel').getByRole('button', { name: 'Save a version' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save a version' });
  await dialog.getByRole('textbox', { name: 'Name' }).fill('v1');
  const save = dialog.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  await save.click();
  await expect(page.getByText('Saved version "v1"')).toBeVisible();
  expect(saves).toBe(1);
});

/**
 * Autosaves and named versions share one cap, and a save is never refused for it: the older
 * autosaves make room first, and a named version that may go instead is said before the save,
 * rewritten name or not, since saving a version saves the game first.
 */
test('at the cap, a save says which named version it lets go', async ({ page }) => {
  await mockEditor(page, {
    maxVersions: 3,
    versions: [{ name: 'save-1', date: '2026-09-11T10:00:00.000Z' }],
    checkpoints: [
      { name: 'v2', date: '2026-09-11T09:00:00.000Z' },
      { name: 'v1', date: '2026-09-11T08:00:00.000Z' },
    ],
  });

  await page.goto(editorUrl('game'));
  await versionsChip(page).click();
  await page.locator('nc-popover-panel').getByRole('button', { name: 'Save a version' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save a version' });
  await expect(dialog.getByText('3 of 3 versions')).toBeVisible();
  const save = dialog.getByRole('button', { name: 'Save', exact: true });

  const name = dialog.getByRole('textbox', { name: 'Name' });
  await name.fill('v3');
  await expect(dialog.getByText('May make room by letting go of "v1"')).toBeVisible();
  await expect(save).toBeEnabled();
  // Rewriting a name still saves the game first, which may open an autosave that needs room.
  await name.fill('v2');
  await expect(dialog.getByText('Overwrites the version "v2"')).toBeVisible();
  await expect(dialog.getByText('May make room by letting go of "v1"')).toBeVisible();
  // Rewriting the oldest lets nothing else go: the server drops it before writing it again.
  await name.fill('v1');
  await expect(dialog.getByText('Overwrites the version "v1"')).toBeVisible();
  await expect(dialog.getByText(/May make room/)).toHaveCount(0);
});
