import type { Page } from '@playwright/test';
import * as Y from 'yjs';

import { EditableGame } from '../../packages/engine/src/game/EditableGame';
import { FIRST_MAP_ID } from '../../packages/engine/src/game/keys';
import {
  defaultInstrument,
  defaultPattern,
  defaultSfx,
  defaultSong,
  type Note,
} from '../../packages/engine/src/sound/model';
import { editorUrl, mockEditor, PROJECT_ID, projectRoute } from '../editor-mocks';
import { expect, test } from '../fixtures';
import { boxOf, takesThumbAboveHelp } from './helpers';

// With the scrollbars Playwright hides: one of them stands under the Help tab.
test.use({
  viewport: { width: 1920, height: 1030 },
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
});

const MAIN_NOW = [
  'function _init()',
  '  x = 64',
  '  y = 90',
  '  speed = 2',
  'end',
  '',
  'function _update()',
  '  if input.down("left") then x = x - speed end',
  '  if input.down("right") then x = x + speed end',
  'end',
].join('\n');

const MAIN_THEN = [
  'function _init()',
  '  x = 64',
  '  y = 80',
  'end',
  '',
  'function _update()',
  '  if input.down("left") then x = x - 1 end',
  '  if input.down("right") then x = x + 1 end',
  'end',
  '-- jump next',
].join('\n');

/** A saved game whose `main` reads `main`, with an extra file and a tile on the first map. */
function savedGame(
  main: string,
  extra: { id: string; name: string; text: string },
  tile: number,
): Buffer {
  const doc = new Y.Doc();
  const game = new EditableGame(doc);
  game.seedDefaults();
  const file = game.files.find((held) => held.id === 'main');
  game.transact(() => {
    file?.text.delete(0, file.text.length);
    file?.text.insert(0, main);
  });
  game.addFile(extra.name, extra.text, extra.id);
  game.maps.find((map) => map.id === FIRST_MAP_ID)?.setTile(3, 3, tile);
  // A sprite drawn since the version: a pixel of sprite 1 the version does not have.
  if (tile) {
    game.sheets[0]?.setPixel(9, 1, 4);
    game.setNetPermission('players.score', 3);
    game.setInstrument({ ...defaultInstrument('bell'), name: 'bell' });
    game.addAction({ name: 'dash', label: 'Dash' });
  }
  return Buffer.from(Y.encodeStateAsUpdate(doc));
}

const NOW = savedGame(MAIN_NOW, { id: 'player', name: 'player', text: 'player = {}' }, 2);
const ENEMY = { id: 'enemy', name: 'enemy', text: 'enemy = {}\nhp = 3' };
const THEN = savedGame(MAIN_THEN, ENEMY, 0);

test.beforeEach(async ({ page }) => {
  await mockEditor(page, {
    content: NOW,
    checkpoints: [{ name: 'first level', date: '2026-11-20T10:00:00.000Z' }],
  });
  await page.route(projectRoute('checkpoints/*'), (route) =>
    route.fulfill({ status: 200, body: THEN, contentType: 'application/octet-stream' }),
  );
});

/**
 * What a multipart review carried: its revision, its categories, and which documents came as files.
 * The documents are game states the server never reads: only their presence is checked.
 */
function formOf(body: Buffer | null): {
  revision: number;
  categories: string[];
  files: string[];
} {
  const text = body?.toString('latin1') ?? '';
  const fields = [
    ...text.matchAll(/name="([^"]+)"(; filename="[^"]*")?[^]*?\r\n\r\n([^]*?)\r\n--/g),
  ];
  const values = (name: string): string[] =>
    fields.filter(([, key, file]) => key === name && !file).map(([, , , value]) => value ?? '');
  return {
    revision: Number(values('revision')[0]),
    categories: values('categories'),
    files: fields.filter(([, , file]) => file).map(([, key]) => key ?? ''),
  };
}

/** Answers the assistant's working save with THEN as its draft, and keeps what a review sends. */
async function mockAssistant(
  page: Page,
  save: { draft: Buffer; base: Buffer } = { draft: THEN, base: NOW },
): Promise<{ reviews: unknown[]; refuse: { next: boolean } }> {
  const reviews: unknown[] = [];
  const refuse = { next: false };
  await page.route(`**/ai/projects/${PROJECT_ID}/workspace`, (route) =>
    route.fulfill({ json: { revision: 4, updatedAt: '2026-11-27T10:00:00.000Z' } }),
  );
  for (const part of ['draft', 'base'] as const) {
    await page.route(`**/ai/projects/${PROJECT_ID}/workspace/${part}`, (route) =>
      route.fulfill({ body: save[part], contentType: 'application/octet-stream' }),
    );
  }
  await page.route(`**/ai/projects/${PROJECT_ID}/workspace/review`, (route) => {
    if (refuse.next) {
      refuse.next = false;
      return route.fulfill({ status: 409, json: { message: 'The AI save changed' } });
    }
    reviews.push(formOf(route.request().postDataBuffer()));
    return route.fulfill({
      status: 201,
      json: { revision: 4 + reviews.length, updatedAt: '2026-11-27T10:00:00.000Z' },
    });
  });
  return { reviews, refuse };
}

test('takes back part of a saved version, change by change', async ({ page }) => {
  await mockAssistant(page);
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('combobox', { name: 'Compare with' }).click();
  await page.getByRole('option', { name: /first level/ }).click();

  await expect(page.getByText(/0 of \d+ reviewed/)).toBeVisible();
  // Five in CODE, the tile in MAP.
  await expect(page.getByRole('button', { name: '5 Code' })).toBeVisible();
  // The tab of a file the version did not have, and one of a file it had and the project lost.
  await expect(page.getByRole('tab', { name: 'player' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'enemy' })).toBeVisible();
  // Take back the version's first change to main (`y = 80`, no `speed`) and refuse the rest.
  await page.getByRole('button', { name: 'Accept', exact: true }).first().click();
  await expect(page.getByText('1 of 10 reviewed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-review.png' });
  await page.getByRole('button', { name: 'Reject all' }).click();
  await page.getByRole('button', { name: 'Apply', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();

  await expect(page.getByRole('switch', { name: 'Diff' })).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText('y = 80').first()).toBeVisible();
  await expect(page.getByText('speed = 2')).toHaveCount(0);
  await expect(page.getByText('x - speed').first()).toBeVisible();
  await expect(page.getByRole('tab', { name: 'enemy' })).toHaveCount(0);
});

test('a version is not restored while diff mode writes nothing', async ({ page }) => {
  // An autosave older than the named version, so the panel offers one to restore.
  await page.route(projectRoute('versions'), (route) =>
    route.fulfill({ json: { versions: [{ name: 'save-1', date: '2026-11-01T10:00:00.000Z' }] } }),
  );
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.locator('nc-versions-popover').getByRole('button').first().click();
  const restores = page.getByRole('button', { name: /^Restore/ });
  await expect(restores.first()).toBeVisible();
  for (const restore of await restores.all()) {
    await expect(restore).toBeDisabled();
  }
});

test('reviews what the assistant made, and tells it what is left', async ({ page }) => {
  const { reviews } = await mockAssistant(page);
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();

  await expect(page.getByRole('combobox', { name: 'Compare with' })).toContainText('AI changes');
  await expect(page.getByText('0 of 10 reviewed')).toBeVisible();
  await page.getByRole('button', { name: 'Accept', exact: true }).first().click();
  await expect(page.getByText('1 of 10 reviewed')).toBeVisible();
  await page.getByRole('button', { name: 'Accept all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();

  // Taken to the server before anything is written, then told what was written.
  await expect.poll(() => reviews.length).toBe(2);
  expect(reviews[0]).toMatchObject({
    revision: 4,
    files: expect.arrayContaining(['base', 'draft']),
    categories: expect.arrayContaining(['CODE', 'MAPS']),
  });
  expect(reviews[1]).toMatchObject({ revision: 5, categories: [] });
  await expect(page.getByText('y = 80').first()).toBeVisible();
});

test('keeping what the assistant made leaves what someone did since', async ({ page }) => {
  // The assistant started from THEN and only added a line; the project went on to NOW.
  await mockAssistant(page, {
    base: THEN,
    draft: savedGame(`-- by the assistant\n${MAIN_THEN}`, ENEMY, 0),
  });
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();
  await expect(page.getByText('0 of 1 reviewed')).toBeVisible();
  await page.getByRole('button', { name: 'Accept all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();

  await expect(page.getByRole('switch', { name: 'Diff' })).toHaveAttribute('aria-checked', 'false');
  await expect(page.getByText('-- by the assistant').first()).toBeVisible();
  await expect(page.getByText('speed = 2').first()).toBeVisible();
  await expect(page.getByRole('tab', { name: 'player' })).toBeVisible();
});

test('accepting all leaves a conflict to be decided by itself', async ({ page }) => {
  await mockAssistant(page, {
    base: THEN,
    draft: savedGame(MAIN_THEN.replace('y = 80', 'y = 12'), ENEMY, 0),
  });
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();
  await expect(page.getByText('0 of 1 reviewed')).toBeVisible();
  await expect(page.locator('nc-chip', { hasText: 'Conflict' })).toBeVisible();
  await page.getByRole('button', { name: 'Accept all' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByText('0 of 1 reviewed')).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-conflict.png' });
  await page.getByRole('button', { name: 'Accept', exact: true }).first().click();
  await expect(page.getByText('1 of 1 reviewed')).toBeVisible();
});

test('a review refused by the server writes nothing and keeps the choices', async ({ page }) => {
  const { reviews, refuse } = await mockAssistant(page);
  refuse.next = true;
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('button', { name: 'Accept all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();

  await expect(page.getByText('Nothing applied: the assistant wrote meanwhile')).toBeVisible();
  await expect(page.getByRole('switch', { name: 'Diff' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByText('10 of 10 reviewed')).toBeVisible();
  expect(reviews).toHaveLength(0);
  // Out of diff mode the project is as it was.
  await page.getByRole('switch', { name: 'Diff' }).click();
  await expect(page.getByText('speed = 2').first()).toBeVisible();
  await expect(page.getByText('y = 80')).toHaveCount(0);
});

/** Opens an editor on the saved version as what is proposed. */
async function rollback(
  page: Page,
  editor: 'map' | 'art' | 'net' | 'sound' | 'game',
): Promise<void> {
  await mockAssistant(page);
  await page.goto(editorUrl(editor));
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('combobox', { name: 'Compare with' }).click();
  await page.getByRole('option', { name: /first level/ }).click();
}

const note = (step: number, pitch: number, instrument: string, length = 2): Note => ({
  step,
  pitch,
  instrument,
  length,
  volume: 1,
});
const LEAD = [note(0, 72, 'lead'), note(2, 74, 'lead'), note(4, 76, 'lead'), note(8, 71, 'lead')];

/** A game with a sound of each kind, two sheets and two maps, edited further by `edit`. */
function studio(edit: (game: EditableGame) => void = () => undefined): Buffer {
  const doc = new Y.Doc();
  const game = new EditableGame(doc);
  game.seedDefaults();
  game.setInstrument({ ...defaultInstrument('lead'), name: 'lead', duty: 0.25, colour: 4 });
  game.setInstrument({ ...defaultInstrument('soft'), name: 'soft', osc: 'triangle', colour: 13 });
  game.setPattern({ ...defaultPattern('melody', 0, 'melody'), steps: 32, notes: LEAD });
  game.setPattern({
    ...defaultPattern('beat', 1, 'beat'),
    steps: 32,
    notes: [note(0, 48, 'soft')],
  });
  game.setSfx(1, { ...defaultSfx('coin'), notes: [note(0, 72, 'lead'), note(4, 79, 'lead')] });
  game.setSong(0, {
    ...defaultSong(150),
    name: 'theme',
    blocks: [
      { id: 'a', pattern: 'beat', start: 0, repeat: 1, track: 0 },
      { id: 'b', pattern: 'melody', start: 4, repeat: 1, track: 0 },
      { id: 'c', pattern: 'beat', start: 8, repeat: 1, track: 0 },
      { id: 'd', pattern: 'melody', start: 12, repeat: 1, track: 0 },
    ],
  });
  game.addSheet('old', 64, 64, 'old');
  game.sheets[0]?.setFlag(1, 1);
  game.setNetPermission('players.anim', 1);
  edit(game);
  return Buffer.from(Y.encodeStateAsUpdate(doc));
}
const STUDIO = studio();
const PROPOSED = studio((game) => {
  game.setInstrument({
    ...defaultInstrument('lead'),
    name: 'lead',
    osc: 'triangle',
    duty: 0.4,
    colour: 4,
    env: { ...defaultInstrument('lead').env, attack: 0.3 },
    volume: 0.5,
  });
  game.setInstrument({ ...defaultInstrument('bell'), name: 'bell', colour: 8 });
  game.removeSound('instruments', 'soft');
  game.setPattern({
    ...defaultPattern('melody', 0, 'melody'),
    steps: 32,
    bpm: 170,
    notes: [
      note(0, 72, 'lead'),
      note(2, 77, 'lead'),
      note(8, 71, 'lead'),
      note(12, 69, 'lead'),
      note(0, 60, 'bell', 4),
    ],
  });
  game.setPattern({ ...defaultPattern('beat', 1, 'beat'), steps: 32, notes: [] });
  game.setSfx(1, {
    ...defaultSfx('coin'),
    bpm: 200,
    notes: [note(0, 72, 'lead'), note(4, 81, 'lead')],
  });
  game.setSong(0, {
    ...defaultSong(160),
    name: 'theme',
    blocks: [
      { id: 'b0', pattern: 'beat', start: 0, repeat: 2, track: 0 },
      { id: 'b1', pattern: 'beat', start: 8, repeat: 1, track: 0 },
      { id: 'b2', pattern: 'beat', start: 12, repeat: 1, track: 0 },
      { id: 'b3', pattern: 'melody', start: 18, repeat: 1, track: 0 },
    ],
  });
  game.sheets[0]?.setFlag(1, 6);
  game.sheets[0]?.setPixel(9, 1, 8);
  game.setPaletteColour(4, '#ff9a1f');
  game.addSheet('bat', 64, 64, 'bat');
  game.removeSheet('old');
  game.maps[0]?.setTile(5, 4, 1);
  game.maps[0]?.setTile(6, 4, 1);
  game.resizeMap(FIRST_MAP_ID, 160, 32);
  game.setNetPermission('players.anim', 3);
  game.setNetPermission('players.score', 1);
});

/** Opens an editor on what the assistant made of the studio game. */
async function review(page: Page, editor: 'map' | 'art' | 'net' | 'sound'): Promise<void> {
  await mockEditor(page, { content: STUDIO, checkpoints: [] });
  await mockAssistant(page, { base: STUDIO, draft: PROPOSED });
  await page.goto(editorUrl(editor));
  await page.getByRole('switch', { name: 'Diff' }).click();
  await expect(page.getByText(/0 of \d+ reviewed/)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Changes' })).toHaveCount(0);
}

test('CODE draws what a change takes out and what it puts in as two blocks', async ({ page }) => {
  const rewritten = [
    'Terrain = { spans = {}, flags = { platform = 0 } }',
    '',
    'function Terrain.hasFlag(sprite, flag)',
    '  -- Empty map cells are always air, even if the first sprite carries this flag.',
    '  return sprite ~= 0 and map.flag(sprite, flag)',
    'end',
    '',
    ...MAIN_NOW.split('\n').map((line) => line.replace('speed = 2', 'speed = 3')),
  ].join('\n');
  const old = [
    'Terrain = { spans = {} }',
    'function Terrain.isPlatform(tile, stageId)',
    '  local first = Stages[stageId].firstSprite + 200',
    '  return tile >= first and tile < first + 3',
    'end',
    '',
    MAIN_NOW,
  ].join('\n');
  const extra = { id: 'player', name: 'player', text: 'player = {}' };
  const base = savedGame(old, extra, 2);
  await mockEditor(page, { content: base, checkpoints: [] });
  await mockAssistant(page, { base, draft: savedGame(rewritten, extra, 2) });
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();
  await expect(page.locator('[data-line="removed"]').first()).toBeVisible();

  const lines = await page
    .locator('[data-line]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-line')));
  // In every run of changed lines, nothing that goes comes after something that comes.
  expect(lines.join(' ')).not.toContain('added removed');
  const speed = page.locator('[data-line]').filter({ hasText: 'speed = ' });
  await expect(speed).toHaveText([/speed = 2/, /speed = 3/]);
  await expect(page.locator('nc-code-diff .line-through')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/diff-code-blocks.png' });
  // The Help tab stands over the right edge: at its height, a click meant for Reject would open it.
  const pair = await boxOf(page.locator('[data-line] nc-hunk-actions').first());
  const help = await boxOf(page.getByRole('button', { name: 'Help (F1)' }));
  expect(pair.x + pair.width).toBeLessThanOrEqual(help.x);

  // Accepted, only the new line is left, and it is plain.
  await speed.first().click();
  await expect(speed).toHaveText([/speed = 3/]);
  await expect(speed).toHaveAttribute('data-line', 'same');
});

test('CODE keeps the thumb of a very long diff from being lost under the Help tab', async ({
  page,
}) => {
  const long = Array.from({ length: 4000 }, (_, i) => `-- line ${String(i)}`).join('\n');
  const extra = { id: 'player', name: 'player', text: 'player = {}' };
  const base = savedGame(long, extra, 2);
  await mockEditor(page, { content: base, checkpoints: [] });
  await mockAssistant(page, { base, draft: savedGame(`speed = 3\n${long}`, extra, 2) });
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();
  await expect(page.locator('[data-line="added"]').first()).toBeVisible();
  await takesThumbAboveHelp(page, page.locator('nc-code-diff .overflow-auto'));
});

test('MAP marks the changed areas and takes one back', async ({ page }) => {
  await rollback(page, 'map');
  const area = page.getByRole('button', { name: 'Area at 3, 3' });
  await area.click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: '1 Map' })).toHaveCount(0);
  // Decided, it can still be taken back.
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(page.getByRole('button', { name: '1 Map' })).toBeVisible();
});

test('MAP says its new size in its header and draws its old and new bounds', async ({ page }) => {
  await review(page, 'map');
  await expect(page.getByText('160 × 32', { exact: true })).toBeVisible();
  await expect(page.locator('del', { hasText: '128 × 32' })).toBeVisible();
  await page.getByRole('button', { name: 'Area at 5, 4' }).click();
  await expect(page.getByText('+2 tiles')).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-map.png' });
  const hold = page.getByRole('button', { name: 'Hold for before' });
  await hold.dispatchEvent('pointerdown');
  await expect(page.getByRole('button', { name: 'Area at 5, 4' })).toHaveCount(0);
  await hold.dispatchEvent('pointerup');
  await expect(page.getByRole('button', { name: 'Area at 5, 4' })).toBeVisible();
});

test('ART shows a sprite before and after, and its flags in their own section', async ({
  page,
}) => {
  await review(page, 'art');
  await page.getByRole('button', { name: 'Sprite 1' }).first().dispatchEvent('pointerdown');
  await expect(page.getByText('Before', { exact: true }).last()).toBeVisible();
  // The flags are in the panel: which came, which went, and one decision for them.
  await expect(page.getByText('Flags, sprite 001')).toBeVisible();
  for (const bit of ['Flag 0', 'Flag 1', 'Flag 2']) {
    await expect(page.getByText(bit, { exact: true })).toBeVisible();
  }
  const flags = page.getByText('3 flag changes');
  await expect(flags).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-art.png' });
  await flags.locator('..').getByRole('button', { name: 'Accept' }).click();
  await expect(page.getByText(/1 of \d+ reviewed/)).toBeVisible();
  // Pixels and flags of one sprite are two decisions.
  await page.getByRole('button', { name: 'Sprite 1' }).first().dispatchEvent('pointerdown');
  await page.getByRole('button', { name: 'Accept', exact: true }).first().click();
  await expect(page.getByText(/2 of \d+ reviewed/)).toBeVisible();
});

test('ART shows one side alone, and a colour as it was', async ({ page }) => {
  await review(page, 'art');
  await expect(page.getByText('#ffd100')).toBeVisible();
  await expect(page.getByText('#ff9a1f')).toBeVisible();
  const sides = page.getByRole('radiogroup', { name: 'What the sheet shows' });
  await sides.getByRole('radio', { name: 'Before' }).click();
  await expect(page.getByRole('button', { name: 'Sprite 1' })).toHaveCount(0);
  await sides.getByRole('radio', { name: 'Diff' }).click();
  await expect(page.getByRole('button', { name: 'Sprite 1' }).first()).toBeVisible();
  // A sheet that came, and one that goes, are decided over the sheet.
  await page.getByRole('tab', { name: /bat/ }).click();
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: /old/ }).click();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Undo' }).last()).toBeVisible();
});

test('NET washes the rules that changed and takes one back', async ({ page }) => {
  await rollback(page, 'net');
  const row = page.getByRole('row', { name: /score/ });
  await expect(row).toBeVisible();
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: '1 Net' })).toHaveCount(0);
});

test('NET strikes the rule a path had', async ({ page }) => {
  await review(page, 'net');
  const row = page.getByRole('row', { name: /anim/ });
  await expect(row.locator('del')).toHaveText('R-');
  await page.screenshot({ path: 'test-results/diff-net.png' });
  await row.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(row.locator('del')).toHaveCount(0);
});

test('SOUND marks each setting of an instrument, with what it was', async ({ page }) => {
  await review(page, 'sound');
  await page.getByRole('tab', { name: /Instruments/ }).click();
  await page.getByRole('listitem').filter({ hasText: 'lead' }).last().click();
  await expect(page.locator('del', { hasText: 'Square' })).toBeVisible();
  await expect(page.locator('del', { hasText: '25%' })).toBeVisible();
  await expect(page.locator('del', { hasText: '10 ms' })).toBeVisible();
  await expect(page.locator('del', { hasText: '-2 dB' })).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-sound-instruments.png' });
  const before = await page.getByText(/of \d+ reviewed/).textContent();
  await page.getByRole('button', { name: 'Accept', exact: true }).first().click();
  await expect(page.getByText(before ?? '')).toHaveCount(0);
  await expect(page.locator('del', { hasText: 'Square' })).toHaveCount(0);
  // The other settings are still to decide.
  await expect(page.locator('del', { hasText: '10 ms' })).toBeVisible();
  await page.getByRole('listitem').filter({ hasText: 'bell' }).last().click();
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  await page.getByRole('listitem').filter({ hasText: 'soft' }).last().click();
  await expect(page.getByRole('button', { name: 'Keep', exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-sound-gone.png' });
});

test('SOUND marks the notes of a pattern, by instrument and one by one', async ({ page }) => {
  await review(page, 'sound');
  await expect(page.getByText('~1 +1 −1 notes')).toBeVisible();
  await expect(page.getByText('+1 notes', { exact: true })).toBeVisible();
  await expect(page.locator('del', { hasText: '124' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'My picks' })).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-sound-patterns.png' });
  // The note that moved, pressed where it is now.
  const roll = page.locator('nc-piano-roll canvas').first();
  const pitch = 77;
  await roll.click({ position: { x: 2 * 24 + 20, y: (95 - pitch) * 20 + 24 + 10 } });
  await expect(page.getByText('D5 → F5')).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-sound-note.png' });
  await page.getByRole('button', { name: 'Accept', exact: true }).last().click();
  await page.keyboard.press('Escape');
  await expect(page.getByText('D5 → F5')).toBeVisible();
});

test('SOUND marks an effect and the blocks of a music', async ({ page }) => {
  await review(page, 'sound');
  await page.getByRole('tab', { name: /SFX/i }).click();
  await page.getByRole('button', { name: /, SFX$/ }).click();
  await page.getByRole('menuitem', { name: /coin/ }).click();
  await page.keyboard.press('Escape');
  await expect(page.locator('del', { hasText: '240' })).toBeVisible();
  await expect(page.getByText('~1 notes')).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-sound-sfx.png' });
  await page.getByRole('tab', { name: /Timeline/ }).click();
  await expect(page.locator('[data-change]')).toHaveCount(4);
  await expect(page.getByText('×1 → ×2')).toBeVisible();
  await expect(page.getByText('new block')).toBeVisible();
  await expect(page.locator('del', { hasText: '150' })).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-sound-timeline.png' });
  await page.locator('[data-change="DELETED"]').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('[data-change]')).toHaveCount(3);
});

test('a sheet, a map, a palette and each sound are decided whole', async ({ page }) => {
  await review(page, 'map');
  // By the keyboard, which goes on from the undo that takes the place of the two.
  await page.getByRole('button', { name: 'Accept map' }).press('Enter');
  await expect(
    page.getByRole('button', { name: 'Undo' }).and(page.locator(':focus')),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /Map$/ }).filter({ hasText: /\d/ })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/diff-entry-map.png' });
  // Undone, its changes wait again, and one refused leaves the rest to be taken together.
  await page.locator('nc-diff-change').getByRole('button', { name: 'Undo' }).first().click();
  await expect(page.getByRole('button', { name: 'Accept map' })).toBeVisible();
  await page.getByRole('button', { name: 'Reject map' }).click();
  await expect(page.getByRole('button', { name: 'Accept map' })).toHaveCount(0);
  await expect(page.getByText(/2 of \d+ reviewed/)).toBeVisible();

  await page.getByRole('button', { name: /Art$/ }).first().click();
  await expect(page.getByRole('button', { name: 'Accept sheet' })).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-entry-art.png' });
  await page.getByRole('button', { name: 'Accept sheet' }).click();
  await expect(page.getByText(/4 of \d+ reviewed/)).toBeVisible();
  await page.getByRole('button', { name: 'Reject palette' }).click();
  await expect(page.getByText(/5 of \d+ reviewed/)).toBeVisible();
  // One that comes or goes whole keeps its own words.
  await page.getByRole('tab', { name: /bat/ }).click();
  await expect(page.getByRole('button', { name: 'Create', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept sheet' })).toHaveCount(0);
});

test('SOUND decides an instrument, a pattern, an effect and a music whole', async ({ page }) => {
  await review(page, 'sound');
  await page.getByRole('button', { name: 'Accept pattern' }).click();
  await expect(page.locator('nc-piano-roll')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept pattern' })).toHaveCount(0);
  await expect(page.locator('del', { hasText: '124' })).toHaveCount(0);
  await page.getByRole('tab', { name: /Instruments/ }).click();
  await page.getByRole('listitem').filter({ hasText: 'lead' }).last().click();
  await page.screenshot({ path: 'test-results/diff-entry-instrument.png' });
  await page.getByRole('button', { name: 'Accept instrument' }).click();
  await expect(page.locator('del')).toHaveCount(0);
  await page.getByRole('tab', { name: /SFX/i }).click();
  await page.getByRole('button', { name: /, SFX$/ }).click();
  await page.getByRole('menuitem', { name: /coin/ }).click();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Reject effect' }).click();
  await expect(page.locator('del', { hasText: '240' })).toHaveCount(0);
  await page.getByRole('tab', { name: /Timeline/ }).click();
  await page.screenshot({ path: 'test-results/diff-entry-music.png' });
  await page.getByRole('button', { name: 'Accept music' }).click();
  await expect(page.locator('[data-change]')).toHaveCount(0);
});

test('the confirmation lists the lines whose sprite number cannot follow', async ({ page }) => {
  const game = (edit: (held: EditableGame) => void = () => undefined): Buffer => {
    const doc = new Y.Doc();
    const held = new EditableGame(doc);
    held.seedDefaults();
    edit(held);
    return Buffer.from(Y.encodeStateAsUpdate(doc));
  };
  const base = game();
  const draft = game((held) => {
    held.addSheet('one', 64, 64, 's1');
    held.addSheet('two', 64, 64, 's2');
    held.setFileText(held.files[0]?.id ?? '', 'gfx.draw_sprite(320 + pose, 0, 0)');
  });
  await mockEditor(page, { content: base, checkpoints: [] });
  await mockAssistant(page, { base, draft });
  await page.goto(editorUrl('art'));
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('tab', { name: /one/ }).click();
  await page.getByRole('button', { name: 'Discard', exact: true }).click();
  await page.getByRole('button', { name: 'Accept all' }).click();
  await expect(page.getByRole('dialog')).toContainText('cannot follow');
  await expect(page.getByRole('dialog')).toContainText(':1');
});

test('GAME marks the controls that changed and takes one back', async ({ page }) => {
  await rollback(page, 'game');
  await page.getByRole('tab', { name: /Inputs/ }).click();
  const row = page.getByRole('row', { name: /Dash/ });
  await expect(row).toBeVisible();
  await expect(page.getByRole('button', { name: '1 Game' })).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-game.png' });
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: '1 Game' })).toHaveCount(0);
  // Struck and still listed, so that it can be taken back.
  await row.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: '1 Game' })).toBeVisible();
});
