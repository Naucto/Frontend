import type { Page } from '@playwright/test';

import { uuidOf } from '../packages/api-client/testing';
import { editorUrl, mockEditor, projectRoute } from './editor-mocks';
import { expect, test } from './fixtures';
import { mockAccount } from './mocks/account';
import { answer } from './mocks/session';

const button = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('button', { name, exact: true });

test('signs the other devices out at once, and says when it could not', async ({ page }) => {
  await mockAccount(page, { password: 'hunter2hunter' });
  const statuses = [502, 204];
  let asked = 0;
  await page.route('**/auth/logout/others', (route) => {
    asked += 1;
    return route.fulfill({ status: statuses.shift() ?? 204 });
  });
  await page.goto('/settings/account');

  await button(page, 'Sign out').click();
  await expect(page.getByText('Your other devices are not signed out. Try again.')).toBeVisible();
  await button(page, 'Sign out').click();
  await expect(page.getByText('Signed out everywhere else')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\/account$/);
  expect(asked).toBe(2);
});

const assistant = (seed: number, clientName: string): Record<string, unknown> => ({
  id: uuidOf(seed),
  clientName,
  createdAt: '2026-11-28T09:00:00.000Z',
  lastUsedAt: null,
});

test('disconnects every assistant after asking, and offers it from two up', async ({ page }) => {
  await mockAccount(page, { password: 'hunter2hunter' });
  let grants = [assistant(1, 'Claude Code')];
  let revoked = 0;
  await page.route('**/ai/grants', (route) => {
    if (route.request().method() === 'DELETE') {
      revoked += 1;
      grants = [];
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({ json: grants });
  });
  await page.goto('/settings/assistant');
  await expect(button(page, 'Disconnect')).toBeVisible();
  await expect(button(page, 'Disconnect all')).toHaveCount(0);

  grants = [assistant(1, 'Claude Code'), assistant(2, 'Codex')];
  await page.reload();
  await button(page, 'Disconnect all').click();
  const dialog = page.getByRole('dialog').filter({ hasText: 'Disconnect all assistants?' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  expect(revoked).toBe(0);

  await button(page, 'Disconnect all').click();
  await dialog.getByRole('button', { name: 'Disconnect all' }).click();
  await expect(page.getByText('No assistant connected')).toBeVisible();
  expect(revoked).toBe(1);
});

/** From now on the server knows no session of this browser, as once it is ended from elsewhere. */
async function endSession(page: Page): Promise<void> {
  await page.route('**/auth/refresh', answer(401, { message: 'ended' }));
  await page.route('**/users/**', answer(401, { message: 'ended' }));
}

test('says so to a device signed out from elsewhere, at its next request', async ({ page }) => {
  await mockAccount(page, { password: 'hunter2hunter' });
  await page.goto('/settings/account');
  await expect(button(page, 'Sign out')).toBeVisible();
  await endSession(page);
  await page.getByLabel('Display name').fill('Lena M.');
  await page.keyboard.press('Enter');

  const ended = page.getByRole('dialog').filter({ hasText: 'You have been signed out' });
  await expect(ended).toBeVisible();
  await ended.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fsettings%2Faccount$/);
});

test('an editor signed out from elsewhere keeps its game, and saves it once signed in again', async ({
  page,
}) => {
  let ended = false;
  const saved: string[] = [];
  await mockEditor(page);
  await mockAccount(page, { password: 'hunter2hunter' });
  await page.route('**/auth/refresh', (route) =>
    ended ? answer(401, { message: 'ended' })(route) : route.fallback(),
  );
  await page.route('**/auth/login', (route) => {
    ended = false;
    return route.fulfill({ status: 201, json: { access_token: 'tok1', recent_for: 900 } });
  });
  await page.route(projectRoute('content'), (route) => {
    if (route.request().method() !== 'PATCH') {
      return route.fallback();
    }
    saved.push(ended ? 'refused' : 'saved');
    return ended ? answer(401, { message: 'ended' })(route) : route.fallback();
  });
  await page.goto(editorUrl('game'));
  const name = page.getByRole('textbox', { name: 'Name' });
  await expect(name).toHaveValue('Platformer');
  ended = true;
  await name.fill('Platformer II');

  const told = page.getByRole('dialog').filter({ hasText: 'You have been signed out' });
  await expect(told).toBeVisible();
  expect(saved.at(-1)).toBe('refused');
  await told.getByRole('button', { name: 'Sign in' }).click();

  // Over the game, which is still there.
  const form = page.getByRole('dialog').filter({ hasText: 'This needs an account' });
  await expect(form).toBeVisible();
  await expect(page).toHaveURL(/\/edit\//);
  await form.getByLabel('Email').fill('lena@naucto.test');
  await form.getByLabel('Password').fill('hunter2hunter');
  await form.getByRole('button', { name: 'Sign in' }).click();

  await expect(form).toHaveCount(0);
  await expect(name).toHaveValue('Platformer II');
  await expect.poll(() => saved.at(-1)).toBe('saved');
});
