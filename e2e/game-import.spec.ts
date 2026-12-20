import type { Page } from '@playwright/test';
import * as Y from 'yjs';

import { uuidOf } from '../packages/api-client/testing';
import { EditableGame } from '../packages/engine/src/game/EditableGame';
import { GAME_SCHEMA_VERSION, KEYS } from '../packages/engine/src/game/keys';
import { expect, test } from './fixtures';
import { hubGame, mockProjects } from './mocks/hub';
import { answer, mockSignedIn } from './mocks/session';

interface Fixture {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/** A game as the GAME tab exports it: the whole document, one Yjs update. */
function exported(name: string, schema = GAME_SCHEMA_VERSION): Fixture {
  const doc = new Y.Doc();
  const game = new EditableGame(doc);
  game.seedDefaults();
  game.destroy();
  doc.transact(() => {
    doc.getMap(KEYS.meta).set('schemaVersion', schema);
    doc.getText(KEYS.projectName).insert(0, 'Space Blaster 2');
    doc.getText(KEYS.shortDescription).insert(0, 'Shoot the rocks');
    doc.getText(KEYS.projectTags).insert(0, '["arcade","space"]');
  });
  return {
    name,
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(Y.encodeStateAsUpdate(doc)),
  };
}

/** The editor of the draft the import made, on whichever tab it opens. */
const EDITOR = new RegExp(`/edit/${uuidOf(9)}(/|$)`);

const NOT_A_GAME: Fixture = {
  name: 'notes.ncto',
  mimeType: 'application/octet-stream',
  buffer: Buffer.from('groceries: eggs, milk\n'),
};

interface Sent {
  name: string | null;
  shortDesc: string | null;
  tags: string[];
  bytes: number;
}

/**
 * My games with one draft, the server's limits, and an import route answering `status`. What each
 * import sent is recorded as the server would read it.
 */
async function mockMyGames(
  page: Page,
  {
    status = 201,
    body = {},
    maxBlobBytes = 16 * 1024 * 1024,
    suspension = null,
  }: {
    status?: number;
    body?: Record<string, unknown>;
    maxBlobBytes?: number;
    suspension?: { since: string; until: string | null } | null;
  } = {},
): Promise<Sent[]> {
  await mockSignedIn(page, { suspension });
  await mockProjects(page, [hubGame(100, 'Draft 1', { publishedAt: null })]);
  await page.route('**/users/me/collections*', answer(200, []));
  await page.route(
    '**/projects/limits',
    answer(200, { maxContentBytes: 1258291, maxBlobBytes, maxVersions: 24 }),
  );
  const sent: Sent[] = [];
  await page.route('**/projects/import', async (route) => {
    const request = route.request();
    const form = await new Request('http://form', {
      method: 'POST',
      headers: { 'content-type': request.headers()['content-type'] ?? '' },
      body: request.postDataBuffer(),
    }).formData();
    const file = form.get('file');
    sent.push({
      name: form.get('name') as string | null,
      shortDesc: form.get('shortDesc') as string | null,
      tags: form.getAll('tags') as string[],
      bytes: file instanceof Blob ? file.size : 0,
    });
    await route.fulfill({
      status,
      json: status === 201 ? { id: uuidOf(9), name: form.get('name'), ...body } : body,
    });
  });
  return sent;
}

async function choose(page: Page, file: Fixture): Promise<void> {
  const chooser = page.waitForEvent('filechooser');
  await page.getByTestId('import-game').click();
  await (await chooser).setFiles(file);
}

test('an exported game becomes a draft named as the game, and the editor opens on it', async ({
  page,
}) => {
  const sent = await mockMyGames(page);
  await page.goto('/games');
  const drafts = page.getByTestId('shelf-drafts');
  await expect(drafts.getByRole('link', { name: 'New game' })).toBeVisible();
  await expect(drafts.getByRole('button', { name: 'Import' })).toBeVisible();

  await choose(page, exported('blaster-export.ncto'));

  await expect(page).toHaveURL(EDITOR);
  expect(sent).toHaveLength(1);
  expect(sent[0]).toMatchObject({
    name: 'Space Blaster 2',
    shortDesc: 'Shoot the rocks',
    tags: ['arcade', 'space'],
  });
  expect(sent[0]?.bytes).toBeGreaterThan(0);
});

test('the steps show while the game goes up, a game from an older Naucto says so', async ({
  page,
}) => {
  await mockMyGames(page);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route('**/projects/import', async (route) => {
    await held;
    await route.fulfill({ status: 201, json: { id: uuidOf(9) } });
  });
  await page.goto('/games');
  await choose(page, exported('old.ncto', GAME_SCHEMA_VERSION - 1));

  await expect(page).toHaveURL('/games/import');
  const bar = page.getByRole('progressbar', { name: 'Import a game' });
  await expect(bar).toHaveAttribute('aria-valuenow', '2');
  await expect(bar).toHaveAttribute('aria-valuetext', 'Uploading');
  const lcd = page.locator('nc-lcd');
  await expect(lcd).toContainText('reading old.ncto');
  await expect(lcd).toContainText('made with an older Naucto');
  await expect(lcd).toContainText('new draft "Space Blaster 2"');
  release();
  await expect(page).toHaveURL(EDITOR);
});

test('a file dropped on the Import disk is imported', async ({ page }) => {
  const sent = await mockMyGames(page);
  await page.goto('/games');
  const zone = page.getByTestId('import-game');
  const file = exported('dropped.ncto');
  const transfer = await page.evaluateHandle(
    ({ name, bytes }) => {
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(bytes)], name));
      return data;
    },
    { name: file.name, bytes: [...file.buffer] },
  );
  await zone.dispatchEvent('dragenter', { dataTransfer: transfer });
  await expect(zone.locator('nc-floppy')).toContainClass('open');
  await zone.dispatchEvent('drop', { dataTransfer: transfer });

  await expect(page).toHaveURL(EDITOR);
  expect(sent[0]?.name).toBe('Space Blaster 2');
});

test('a file that is not a game is refused before anything is sent, and another can be chosen', async ({
  page,
}) => {
  const sent = await mockMyGames(page);
  await page.goto('/games');
  await choose(page, NOT_A_GAME);

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Not a Naucto game');
  await expect(page.getByText('notes.ncto is not a game exported from Naucto.')).toBeVisible();
  await expect(page.getByRole('main').getByRole('link', { name: 'My games' })).toHaveAttribute(
    'href',
    '/games',
  );
  expect(sent).toHaveLength(0);

  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Choose another file' }).click();
  await (await chooser).setFiles(exported('second-try.ncto'));
  await expect(page).toHaveURL(EDITOR);
  expect(sent).toHaveLength(1);
});

test('a game from a newer Naucto asks for a reload and sends nothing', async ({ page }) => {
  const sent = await mockMyGames(page);
  await page.goto('/games');
  await choose(page, exported('future.ncto', GAME_SCHEMA_VERSION + 1));

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Made with a newer Naucto');
  await expect(page.getByRole('button', { name: 'Reload' })).toBeVisible();
  expect(sent).toHaveLength(0);
});

test('a file over the limit the server gives is refused by its size', async ({ page }) => {
  const sent = await mockMyGames(page, { maxBlobBytes: 1024 });
  await page.goto('/games');
  await choose(page, { ...NOT_A_GAME, name: 'huge.ncto', buffer: Buffer.alloc(4096) });

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Too large to import');
  await expect(page.getByText('huge.ncto is 4 kB. A game may hold 1 kB.')).toBeVisible();
  expect(sent).toHaveLength(0);
});

test('a game the server finds too large reads as too large, without sizes it does not know', async ({
  page,
}) => {
  await mockMyGames(page, { status: 413, body: { message: 'File too large' } });
  await page.goto('/games');
  await choose(page, exported('blaster.ncto'));

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Too large to import');
  await expect(page.getByText('blaster.ncto is larger than a game may hold.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Choose another file' })).toBeVisible();
});

test('a failed upload can be sent again', async ({ page }) => {
  const sent = await mockMyGames(page, { status: 502 });
  await page.goto('/games');
  await choose(page, exported('blaster.ncto'));

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Could not import the game');
  await page.unroute('**/projects/import');
  await page.route('**/projects/import', answer(201, { id: uuidOf(9) }));
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page).toHaveURL(EDITOR);
  expect(sent).toHaveLength(1);
});

test('a suspended account is told so on the press, and no picker opens', async ({ page }) => {
  await mockMyGames(page, {
    suspension: { since: '2026-12-18T10:00:00.000Z', until: '2026-12-27T10:00:00.000Z' },
  });
  let chosen = false;
  page.on('filechooser', () => {
    chosen = true;
  });
  await page.goto('/games');
  await page.getByTestId('import-game').click();

  await expect(page.locator('nc-toast-host')).toContainText(
    'Your account is suspended, so this is not available for now.',
  );
  expect(chosen).toBe(false);
});

test('an account signed out meanwhile is told so, and trying again asks it to sign in', async ({
  page,
}) => {
  await mockMyGames(page, { status: 401, body: { message: 'Unauthorized' } });
  await page.goto('/games');
  await expect(page.getByTestId('import-game')).toBeVisible();
  await page.unroute('**/auth/refresh');
  await page.route('**/auth/refresh', answer(401, { message: 'Unauthorized' }));
  await choose(page, exported('blaster.ncto'));

  const expired = page.getByRole('dialog').filter({ hasText: 'You have been signed out' });
  await expect(expired).toBeVisible();
  await expired.getByRole('button', { name: 'OK' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Could not import the game');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('dialog').filter({ hasText: 'This needs an account' })).toBeVisible();
});

test('an account suspended meanwhile is told why the game did not go up', async ({ page }) => {
  await mockMyGames(page, {
    status: 403,
    body: { message: 'Suspended', code: 'ACCOUNT_SUSPENDED' },
  });
  await page.goto('/games');
  await choose(page, exported('blaster.ncto'));

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Could not import the game');
  await expect(
    page.getByText('Your account is suspended, so this is not available for now.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Try again' })).toHaveCount(0);
});

test('the import page, reached with no file, goes back to My games', async ({ page }) => {
  await mockMyGames(page);
  await page.goto('/games/import');
  await expect(page).toHaveURL('/games');
});
