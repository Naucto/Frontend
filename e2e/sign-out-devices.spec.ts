import type { Locator, Page, Route } from '@playwright/test';

import { uuidOf } from '../packages/api-client/testing';
import { editorUrl, mockEditor, projectRoute } from './editor-mocks';
import { expect, test } from './fixtures';
import { type MockAccount, mockAccount } from './mocks/account';
import { hurryLimits } from './mocks/limits';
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
  await expect(button(page, 'Sign out')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByText('Signed out everywhere else')).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveURL(/\/settings\/account$/);
  await expect(button(page, 'Sign out')).toBeFocused();
  expect(asked).toBe(2);
});

test('gives up on signing the other devices out when no answer comes', async ({ page }) => {
  await hurryLimits(page);
  await mockAccount(page, { password: 'hunter2hunter' });
  await page.route('**/auth/logout/others', () => Promise.resolve());
  await page.goto('/settings/account');

  await button(page, 'Sign out').click();
  await expect(button(page, 'Sign out')).toBeDisabled();
  await expect(page.getByText('Your other devices are not signed out. Try again.')).toBeVisible();
  await expect(button(page, 'Sign out')).toBeEnabled();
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

test('reads the assistants again when disconnecting them all failed half-way', async ({ page }) => {
  await mockAccount(page, { password: 'hunter2hunter' });
  let grants = [assistant(1, 'Claude Code'), assistant(2, 'Codex')];
  await page.route('**/ai/grants', (route) => {
    if (route.request().method() === 'DELETE') {
      grants = [assistant(2, 'Codex')];
      return route.fulfill({ status: 502 });
    }
    return route.fulfill({ json: grants });
  });
  await page.goto('/settings/assistant');
  await button(page, 'Disconnect all').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Disconnect all' }).click();

  await expect(page.getByText('Not disconnected: try again')).toBeVisible();
  await expect(button(page, 'Disconnect')).toHaveCount(1);
  await expect(button(page, 'Disconnect all')).toHaveCount(0);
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

const told = (page: Page): Locator =>
  page.getByRole('dialog').filter({ hasText: 'You have been signed out' });

/** The sign-in form over the game, which is still there. */
async function openForm(page: Page): Promise<Locator> {
  await told(page).getByRole('button', { name: 'Sign in' }).click();
  const form = page.getByRole('dialog').filter({ hasText: 'This needs an account' });
  await expect(form).toBeVisible();
  return form;
}

/**
 * The editor on a game, its session ended from elsewhere at the first edit. `sent` holds what
 * asked to write or to leave, by the token it came with; `signInAs` answers the question.
 */
async function endedInEditor(
  page: Page,
  start: Parameters<typeof mockAccount>[1] = {},
): Promise<{
  account: MockAccount;
  sent: string[];
  signInAs: (who: 'lena' | 'marc') => Promise<void>;
  /** A session is open again, by another way than a password. */
  revive: () => void;
}> {
  let live: string | null = 'tok';
  const sent: string[] = [];
  await mockEditor(page);
  const account = await mockAccount(page, { password: 'hunter2hunter', ...start });
  await page.route('**/auth/refresh', (route) =>
    live === null ? answer(401, { message: 'ended' })(route) : route.fallback(),
  );
  await page.route('**/auth/login', (route) => {
    live = route.request().postData()?.includes('marc') ? 'marc' : 'lena';
    return route.fulfill({ status: 201, json: { access_token: live, recent_for: 900 } });
  });
  await page.route('**/users/profile', async (route) => {
    if (route.request().headers().authorization !== 'Bearer marc') {
      return route.fallback();
    }
    return route.fulfill({
      json: { id: uuidOf(99), username: 'marc', nickname: 'Marc', role: 'User', hasPassword: true },
    });
  });
  const record = (what: string) => (route: Route) => {
    if (route.request().method() === 'GET') {
      return route.fallback();
    }
    const token = route.request().headers().authorization?.replace('Bearer ', '') ?? 'nobody';
    sent.push(`${what} by ${token}`);
    return live === null ? answer(401, { message: 'ended' })(route) : route.fallback();
  };
  await page.route(projectRoute(), record('details'));
  await page.route(projectRoute('content'), record('game'));
  await page.route('**/work-sessions/leave/**', record('leave'));

  await page.goto(editorUrl('game'));
  const name = page.getByRole('textbox', { name: 'Name' });
  await expect(name).toHaveValue('Platformer');
  live = null;
  await name.fill('Platformer II');
  return {
    account,
    sent,
    revive: () => {
      live = 'tok1';
    },
    signInAs: async (who) => {
      const form = await openForm(page);
      await expect(page).toHaveURL(/\/edit\//);
      sent.length = 0;
      await form.getByLabel('Email').fill(`${who}@naucto.test`);
      await form.getByLabel('Password').fill('hunter2hunter');
      await form.getByRole('button', { name: 'Sign in' }).click();
      await expect(form).toHaveCount(0);
    },
  };
}

test('an editor signed out from elsewhere keeps its game, and saves it once signed in again', async ({
  page,
}) => {
  const { sent, signInAs } = await endedInEditor(page);
  await signInAs('lena');

  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Platformer II');
  await expect.poll(() => sent).toEqual(['game by lena', 'details by lena']);
});

test('nothing of an editor leaves in the name of somebody else who signs in over it', async ({
  page,
}) => {
  const { sent, signInAs } = await endedInEditor(page);
  await signInAs('marc');

  await expect(page).toHaveURL(/\/hub$/);
  // Longer than an edit waits to be saved.
  await page.waitForTimeout(4000);
  expect(sent).toEqual([]);
});

test('asks to sign in again at the next save refused, once put off', async ({ page }) => {
  const { sent } = await endedInEditor(page);
  await told(page).getByRole('button', { name: 'OK' }).click();
  await expect(told(page)).toHaveCount(0);
  const refused = sent.length;
  const name = page.getByRole('textbox', { name: 'Name' });

  await name.fill('Platformer III');
  await expect(told(page)).toBeVisible();
  expect(sent).toHaveLength(refused + 1);
  // It came by itself: what was being typed answers nothing.
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  await expect(told(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(told(page)).toHaveCount(0);

  await name.fill('Platformer IV');
  const form = await openForm(page);
  await form.getByRole('button', { name: 'Cancel' }).click();
  await expect(form).toHaveCount(0);

  await name.fill('Platformer V');
  await expect(told(page)).toHaveCount(1);
  // Under a dialog nothing of the page can be found by its role.
  await page.keyboard.press('Escape');
  await expect(name).toHaveValue('Platformer V');
});

for (const provider of ['Google', 'GitHub'] as const) {
  test(`signs in with ${provider} over the editor in a window, and saves what waited`, async ({
    page,
  }) => {
    const id = provider === 'Google' ? 'google' : 'github';
    const { account, sent, revive } = await endedInEditor(page, {
      links: [[id, 'lena@home']],
      picks: 'lena@home',
      waits: true,
    });
    const form = await openForm(page);
    const opened = page.waitForEvent('popup');
    await form.getByRole('button', { name: provider }).click();
    const window = await opened;
    await expect(page).toHaveURL(/\/edit\//);
    sent.length = 0;
    revive();
    await window.getByRole('link', { name: 'Continue' }).click();

    await expect(form).toHaveCount(0, { timeout: 15_000 });
    await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Platformer II');
    await expect.poll(() => sent).toEqual(['game by tok1', 'details by tok1']);
    expect(account.took).toEqual([]);
  });
}

test('links an account over the editor, in the dialog that asked to sign in', async ({ page }) => {
  const { account, sent, revive } = await endedInEditor(page, { picks: 'lena@gmail.com' });
  const form = await openForm(page);
  await form.getByRole('button', { name: 'Google' }).click();

  const step = page.getByRole('dialog').filter({ hasText: 'Is this you?' });
  await expect(step).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole('dialog')).toHaveCount(1);
  sent.length = 0;
  revive();
  await step.getByLabel('Password').fill('hunter2hunter');
  await step.getByRole('button', { name: 'Sign in and link' }).click();
  await expect(page.getByRole('heading', { name: 'Google is linked' })).toBeVisible();
  expect(account.took).toEqual(['linked google']);
  await expect.poll(() => sent).toEqual(['game by tok1', 'details by tok1']);
  await page.getByRole('dialog').getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('textbox', { name: 'Name' })).toHaveValue('Platformer II');
});

test('closes the window of a sign-in over the editor with the form that opened it', async ({
  page,
}) => {
  await endedInEditor(page, { picks: 'lena@gmail.com', waits: true });
  const form = await openForm(page);
  const opened = page.waitForEvent('popup');
  await form.getByRole('button', { name: 'Google' }).click();
  const window = await opened;
  const closed = window.waitForEvent('close');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await closed;
  await expect(page.getByText('That sign-in did not complete.')).toHaveCount(0);
});
