import type { Page } from '@playwright/test';
import * as Y from 'yjs';

import { EditableGame } from '../../packages/engine/src/game/EditableGame';
import { FIRST_MAP_ID } from '../../packages/engine/src/game/keys';
import { defaultInstrument } from '../../packages/engine/src/sound/model';
import { editorUrl, mockEditor, PROJECT_ID, projectRoute } from '../editor-mocks';
import { expect, test } from '../fixtures';

test.use({ viewport: { width: 1920, height: 1030 } });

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

/** Answers the assistant's working save with THEN as its draft, and keeps what a review sends. */
async function mockAssistant(
  page: Page,
  save: { draft: Buffer; base: Buffer } = { draft: THEN, base: NOW },
): Promise<{ reviews: unknown[]; refuse: { next: boolean } }> {
  const reviews: unknown[] = [];
  const refuse = { next: false };
  await page.route(`**/ai/projects/${PROJECT_ID}/workspace`, (route) =>
    route.fulfill({
      json: {
        revision: 4,
        draft: save.draft.toString('base64'),
        base: save.base.toString('base64'),
        updatedAt: '2026-11-27T10:00:00.000Z',
      },
    }),
  );
  await page.route(`**/ai/projects/${PROJECT_ID}/workspace/review`, (route) => {
    if (refuse.next) {
      refuse.next = false;
      return route.fulfill({ status: 409, json: { message: 'The AI save changed' } });
    }
    reviews.push(route.request().postDataJSON());
    return route.fulfill({
      status: 201,
      json: { revision: 4 + reviews.length, draft: null, base: null, updatedAt: null },
    });
  });
  return { reviews, refuse };
}

test('compares the project with a saved version, read only', async ({ page }) => {
  await mockAssistant(page);
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('button', { name: 'Compare from' }).click();
  await page.getByRole('button', { name: /first level/ }).click();
  await page.getByRole('button', { name: 'Compare to' }).click();
  await page.getByRole('button', { name: /Current project/ }).click();

  await expect(page.getByRole('status').filter({ hasText: '10 diffs' })).toBeVisible();
  // Five in CODE, the tile in MAP.
  await expect(page.getByRole('button', { name: '5 Code' })).toBeVisible();
  await expect(page.getByText('Read only')).toBeVisible();
  // The tab of a file the version did not have, and one of a file it had and the project lost.
  await expect(page.getByRole('tab', { name: 'player' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'enemy' })).toBeVisible();
  await expect(page.getByText('speed = 2').first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Accept file' })).toHaveCount(0);
  await page.screenshot({ path: 'test-results/diff-compare.png' });
});

test('takes back part of a saved version, change by change', async ({ page }) => {
  await mockAssistant(page);
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('button', { name: 'Compare to' }).click();
  await page.getByRole('button', { name: /first level/ }).click();

  await expect(page.getByText(/0 of \d+ reviewed/)).toBeVisible();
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

test('reviews what the assistant made, and tells it what is left', async ({ page }) => {
  const { reviews } = await mockAssistant(page);
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.getByRole('switch', { name: 'Diff' }).click();

  await expect(page.getByRole('button', { name: 'Compare to' })).toContainText('AI changes');
  await expect(page.getByText('0 of 10 reviewed')).toBeVisible();
  await page.getByRole('button', { name: 'Accept', exact: true }).first().click();
  await expect(page.getByText('1 of 10 reviewed')).toBeVisible();
  await page.getByRole('button', { name: 'Accept all' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Apply' }).click();

  // Taken to the server before anything is written, then told what was written.
  await expect.poll(() => reviews.length).toBe(2);
  expect(reviews[0]).toMatchObject({
    revision: 4,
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
  await expect(page.getByText('Also changed in the project since')).toBeVisible();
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

test('MAP marks the changed areas and takes one back', async ({ page }) => {
  await mockAssistant(page);
  await page.goto(editorUrl('map'));
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('button', { name: 'Compare to' }).click();
  await page.getByRole('button', { name: /first level/ }).click();

  const area = page.getByRole('button', { name: 'Area at 3, 3' });
  await expect(area).toBeVisible();
  await expect(page.getByRole('list', { name: 'Changes' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: '1 Map' })).toBeVisible();
  await area.click();
  await page.screenshot({ path: 'test-results/diff-map.png' });
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: '1 Map' })).toHaveCount(0);
  // Decided, it can still be taken back.
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(page.getByRole('button', { name: '1 Map' })).toBeVisible();
});

test('ART frames the sprites that changed and shows each before and after', async ({ page }) => {
  await mockAssistant(page);
  await page.goto(editorUrl('art'));
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('button', { name: 'Compare to' }).click();
  await page.getByRole('button', { name: /first level/ }).click();

  await page.getByRole('button', { name: 'Sprite 1' }).first().dispatchEvent('pointerdown');
  await expect(page.getByText('Before', { exact: true })).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-art.png' });
  await page.getByRole('button', { name: 'Accept', exact: true }).last().click();
  await expect(page.getByRole('button', { name: '1 Art' })).toHaveCount(0);
});

test('NET washes the rules that changed and takes one back', async ({ page }) => {
  await mockAssistant(page);
  await page.goto(editorUrl('net'));
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('button', { name: 'Compare to' }).click();
  await page.getByRole('button', { name: /first level/ }).click();

  const row = page.getByRole('row', { name: /score/ });
  await expect(row).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-net.png' });
  await row.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByRole('button', { name: '1 Net' })).toHaveCount(0);
});

test('SOUND marks the instrument that changed and takes it back', async ({ page }) => {
  await mockAssistant(page);
  await page.goto(editorUrl('sound'));
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('button', { name: 'Compare to' }).click();
  await page.getByRole('button', { name: /first level/ }).click();

  const bell = page.getByRole('listitem').filter({ hasText: 'bell' }).first();
  // From none, back past the one of NET.
  await page.getByRole('button', { name: 'Previous change' }).click();
  await expect(page.getByRole('tab', { name: 'Instruments' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(bell).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-sound.png' });
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: '1 Sound' })).toHaveCount(0);
});

test('GAME lists the controls that changed and takes one back', async ({ page }) => {
  await mockAssistant(page);
  await page.goto(editorUrl('game'));
  await page.getByRole('switch', { name: 'Diff' }).click();
  await page.getByRole('button', { name: 'Compare to' }).click();
  await page.getByRole('button', { name: /first level/ }).click();
  await page.getByRole('tab', { name: /Inputs/ }).click();

  const row = page.getByRole('row', { name: /Dash/ });
  await expect(row).toBeVisible();
  await expect(page.getByRole('button', { name: '1 Game' })).toBeVisible();
  await page.screenshot({ path: 'test-results/diff-game.png' });
  await row.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByRole('button', { name: '1 Game' })).toHaveCount(0);
});

test('what is new is seen and decided where it is, in every editor', async ({ page }) => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, NOW);
  const game = new EditableGame(doc);
  game.setInstrument({ ...defaultInstrument('harp'), name: 'harp' });
  game.addSheet('extra', 64, 64, 'extra');
  game.addMap('cave', 32, 32, 'cave');
  game.setPaletteColour(4, '#00ff00');
  game.resizeMap(FIRST_MAP_ID, 160, 32);
  await mockAssistant(page, { base: NOW, draft: Buffer.from(Y.encodeStateAsUpdate(doc)) });
  await page.goto(editorUrl('art'));
  await page.getByRole('switch', { name: 'Diff' }).click();
  await expect(page.getByText('0 of 5 reviewed')).toBeVisible();
  const next = page.getByRole('button', { name: 'Next change' });
  const add = page.getByRole('button', { name: 'Add', exact: true });
  const accept = page.getByRole('button', { name: 'Accept', exact: true });

  for (let i = 0; i < 5; i += 1) {
    await next.click();
    const decide = add.or(accept).first();
    await expect(decide).toBeVisible();
    await page.screenshot({ path: `test-results/diff-in-place-${String(i)}.png` });
    await decide.click();
    await expect(page.getByText(`${String(i + 1)} of 5 reviewed`)).toBeVisible();
  }
});
