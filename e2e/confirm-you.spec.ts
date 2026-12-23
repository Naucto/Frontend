import type { Page } from '@playwright/test';

import { uuidOf } from '../packages/api-client/testing';
import { editorUrl, mockEditor, projectRoute } from './editor-mocks';
import { expect as expectSoon, test } from './fixtures';
import { type MockAccount, mockAccount } from './mocks/account';

/** A provider's window loads the whole app to come back to, which a busy machine takes its time for. */
const expect = expectSoon.configure({ timeout: 15_000 });

const button = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('button', { name, exact: true });

test('changes the password on the new one alone while the last sign-in is recent', async ({
  page,
}) => {
  const account = await mockAccount(page, { password: 'hunter2hunter', recent: true });
  await page.goto('/settings/account');
  await button(page, 'Change').click();

  await expect(page.getByLabel('Current password')).toHaveCount(0);
  await page.getByLabel('New password').fill('correcthorse42');
  await button(page, 'Change password').click();

  await expect(page.getByText('Password changed')).toBeVisible();
  expect(account.password).toBe('correcthorse42');
});

test('goes on with the session a new password opens, the one before being over', async ({
  page,
}) => {
  const account = await mockAccount(page, { password: 'hunter2hunter' });
  let renewals = 0;
  page.on('request', (request) => {
    renewals += request.url().endsWith('/auth/refresh') ? 1 : 0;
  });
  await page.goto('/settings/account');
  await button(page, 'Change').click();
  await page.getByLabel('Current password').fill('hunter2hunter');
  await page.getByLabel('New password').fill('correcthorse42');
  await button(page, 'Change password').click();
  await expect(page.getByText('Password changed')).toBeVisible();

  // The next sensitive change goes through at once: no question, and no detour by a refused token.
  const before = renewals;
  await button(page, 'Delete').click();
  await expect(page.getByRole('dialog').getByLabel('Password')).toHaveCount(0);
  await page.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await expect.poll(() => account.took).toEqual(['password', 'account deleted']);
  expect(renewals).toBe(before);
});

test('asks for the current password once the last sign-in is old', async ({ page }) => {
  const account = await mockAccount(page, { password: 'hunter2hunter' });
  await page.goto('/settings/account');
  await button(page, 'Change').click();
  await page.getByLabel('Current password').fill('nope');
  await page.getByLabel('New password').fill('correcthorse42');
  await button(page, 'Change password').click();
  await expect(page.getByText('That is not your current password.')).toBeVisible();

  await page.getByLabel('Current password').fill('hunter2hunter');
  await button(page, 'Change password').click();
  await expect(page.getByText('Password changed')).toBeVisible();
  expect(account.took).toEqual(['password']);
});

test('sets a first password after Google said who this is, in a window over the page', async ({
  page,
}) => {
  const account = await mockAccount(page, {
    links: [['google', 'lena@gmail.com']],
    picks: 'somebody.else@gmail.com',
  });
  await page.goto('/settings/account');
  await button(page, 'Set a password').click();
  await page.getByLabel('New password').fill('correcthorse42');
  await button(page, 'Set password').click();

  const google = button(page, 'Continue with Google');
  await google.click();
  await expect(
    page.getByText('That Google account does not open this Naucto account.'),
  ).toBeVisible();
  expect(account.password).toBeNull();

  account.picks = 'lena@gmail.com';
  await google.click();
  await expect(page.getByText('Password set', { exact: true })).toBeVisible();
  expect(account.password).toBe('correcthorse42');
});

/** The deletion dialog of an account that has only GitHub, once GitHub said who this is. */
async function provenToDelete(
  page: Page,
): Promise<{ account: MockAccount; dialog: ReturnType<Page['getByRole']>; asked: () => number }> {
  const account = await mockAccount(page, { links: [['github', 'lena']] });
  let asked = 0;
  page.on('request', (request) => {
    asked += request.method() === 'DELETE' ? 1 : 0;
  });
  await page.goto('/settings/account');
  await button(page, 'Delete').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();

  // The window closed by hand leaves the question where it was.
  await button(page, 'Continue with GitHub').click();
  await expect(button(page, 'Continue with GitHub')).toBeEnabled();

  account.picks = 'lena';
  await button(page, 'Continue with GitHub').click();
  await expect(dialog.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
  await expect(button(page, 'Continue with GitHub')).toHaveCount(0);
  // The one the server answered with the question.
  expect(asked).toBe(1);
  return { account, dialog, asked: () => asked };
}

test('deletes an account that has only GitHub on Delete, and not on the proof', async ({
  page,
}) => {
  const { account, dialog, asked } = await provenToDelete(page);
  await page.keyboard.press('Enter');
  await expect(dialog).toBeVisible();
  expect(asked()).toBe(1);
  expect(account.took).toEqual([]);

  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page).toHaveURL(/\/hub/);
  expect(asked()).toBe(2);
  expect(account.took).toEqual(['account deleted']);
});

for (const [way, leave] of [
  ['Cancel', (page: Page) => button(page, 'Cancel').click()],
  ['the cross', (page: Page) => button(page, 'Close').click()],
  ['Escape', (page: Page) => page.keyboard.press('Escape')],
] as const) {
  test(`deletes nothing when the dialog is left by ${way} after the proof`, async ({ page }) => {
    const { account, dialog, asked } = await provenToDelete(page);
    await leave(page);

    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/settings\/account$/);
    expect(asked()).toBe(1);
    expect(account.took).toEqual([]);
  });
}

test('keeps the handle as typed when the question is left, and saves it from there', async ({
  page,
}) => {
  const account = await mockAccount(page, { password: 'hunter2hunter' });
  await page.goto('/settings/account');
  const handle = page.getByLabel('Handle');
  await handle.fill('lena.makes');
  await handle.press('Enter');
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: "Confirm it's you" })).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByText('Not saved')).toBeVisible();
  await expect(handle).toHaveValue('lena.makes');
  await expect(handle).toBeFocused();
  await expect(handle).toHaveAccessibleDescription('Not saved');
  expect(account.took).toEqual([]);

  await button(page, 'Save').click();
  await dialog.getByLabel('Password').fill('hunter2hunter');
  await button(page, 'Continue').click();
  await expect(page.getByText('Not saved')).toHaveCount(0);
  await expect(handle).toHaveValue('lena.makes');
  expect(account.took).toEqual(['profile lena.makes']);
});

test('does not ask before the display name', async ({ page }) => {
  const account = await mockAccount(page, { password: 'hunter2hunter' });
  await page.goto('/settings/account');
  await page.getByLabel('Display name').fill('Lena M.');
  await page.getByLabel('Display name').press('Enter');

  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  expect(account.took).toEqual(['profile ']);
});

test('keeps the code of an assistant while it asks who this is', async ({ page }) => {
  const account = await mockAccount(page, { password: 'hunter2hunter' });
  await page.route('**/ai/device/ACDE-FGHJ', (route) =>
    route.fulfill({
      json: { clientName: 'Codex', expiresAt: '2026-12-28T10:00:00.000Z', returnUrl: null },
    }),
  );
  await page.goto('/assistant/connect?code=ACDE-FGHJ');
  await button(page, 'Connect').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Codex asks to work on your games.')).toBeVisible();
  await expect(button(page, 'Connect')).toBeFocused();
  expect(account.took).toEqual([]);

  await button(page, 'Connect').click();
  await page.getByRole('dialog').getByLabel('Password').fill('hunter2hunter');
  await button(page, 'Continue').click();
  await expect(page.getByText('Connected: you can go back to your assistant.')).toBeVisible();
  expect(account.took).toEqual(['assistant connected']);
});

for (const [name, start] of [
  ['the password', { password: 'hunter2hunter' }],
  ['Google', { links: [['google', 'lena@gmail.com']], picks: 'lena@gmail.com' }],
] as [string, Parameters<typeof mockAccount>[1]][]) {
  test(`leaves the session open until ${name} said who deletes the game`, async ({ page }) => {
    await mockEditor(page);
    const account = await mockAccount(page, start);
    page.on('request', (request) => {
      if (request.url().includes('/work-sessions/leave/')) {
        account.took.push('session left');
      }
    });
    await page.goto(editorUrl('game'));
    const open = page.getByRole('button', { name: 'Delete', exact: true });
    const dialog = page.getByRole('dialog');

    // Left at the question, the editor is as it was.
    await open.click();
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toHaveCount(0);
    expect(account.took).toEqual([]);

    await open.click();
    if (start?.password) {
      await dialog.getByLabel('Password').fill(start.password);
      await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
    } else {
      await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
      await expect(button(page, 'Continue with Google')).toBeVisible();
      expect(account.took).toEqual([]);
      await button(page, 'Continue with Google').click();
    }

    await expect(page).toHaveURL(/\/games$/);
    // The session went with the game: there is none to leave, and the server would answer 404.
    expect(account.took).toEqual(['project deleted']);
  });
}

test('a deletion the server refuses leaves the editor and its session as they were', async ({
  page,
}) => {
  await mockEditor(page);
  const account = await mockAccount(page, {
    password: 'hunter2hunter',
    recent: true,
    deletion: 500,
  });
  let left = 0;
  page.on('request', (request) => {
    left += request.url().includes('/work-sessions/leave/') ? 1 : 0;
  });
  await page.goto(editorUrl('game'));
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page.getByText('Could not delete the game.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeEnabled();
  await expect(page).toHaveURL(/\/edit\//);
  expect(left).toBe(0);

  // Deleted from elsewhere meanwhile: done, then.
  account.deletion = 404;
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page).toHaveURL(/\/games$/);
});

test('waits for a save under way before it deletes the game', async ({ page }) => {
  await mockEditor(page);
  const account = await mockAccount(page, { password: 'hunter2hunter', recent: true });
  let land: () => void = () => undefined;
  await page.route(projectRoute('content'), async (route) => {
    if (route.request().method() === 'GET') {
      return route.fallback();
    }
    account.took.push('save sent');
    await new Promise<void>((resolve) => {
      land = resolve;
    });
    account.took.push('save landed');
    return route.fulfill({ status: 201, json: {} });
  });
  await page.goto(editorUrl('game'));
  await page.getByRole('textbox', { name: 'Name' }).fill('Platformer II');
  await expect.poll(() => account.took).toEqual(['save sent']);

  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();
  await expect(dialog.getByRole('button', { name: 'Close' })).toBeDisabled();
  expect(account.took).toEqual(['save sent']);

  land();
  await expect(page).toHaveURL(/\/games$/);
  expect(account.took).toEqual(['save sent', 'save landed', 'project deleted']);
});

test('leaving the question closes the window of the provider, and nothing is proven', async ({
  page,
}) => {
  const account = await mockAccount(page, {
    links: [['google', 'lena@gmail.com']],
    picks: 'lena@gmail.com',
    waits: true,
  });
  await page.goto('/settings/account');
  await button(page, 'Delete').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  const opened = page.waitForEvent('popup');
  await button(page, 'Continue with Google').click();
  const provider = await opened;
  await expect(provider.getByRole('link', { name: 'Continue' })).toBeVisible();

  const closed = provider.waitForEvent('close');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await closed;
  expect(account.recent).toBe(false);
  expect(account.took).toEqual([]);
});

test('puts the focus on the first way to answer, so that Enter does not cancel', async ({
  page,
}) => {
  const account = await mockAccount(page, {
    links: [['google', 'lena@gmail.com']],
    picks: 'lena@gmail.com',
  });
  await page.goto('/settings/account');
  await page.getByLabel('Handle').fill('lena.makes');
  await page.keyboard.press('Enter');
  await expect(button(page, 'Continue with Google')).toBeFocused();

  await page.keyboard.press('Enter');
  await expect.poll(() => account.took).toEqual(['profile lena.makes']);
});

test('a second tab does not ask again within the time the first one won', async ({
  page,
  context,
}) => {
  const account = await mockAccount(page, { password: 'hunter2hunter' });
  await page.goto('/settings/account');
  await expect(button(page, 'Change')).toBeVisible();
  const other = await context.newPage();
  // The same server: what the first tab proves, the cookie of both tells it.
  await mockAccount(other, { password: 'hunter2hunter' });
  await other.route('**/auth/refresh', (route) =>
    route.fulfill({ json: { access_token: 'tok1', recent_for: account.recent ? 900 : 0 } }),
  );
  await other.goto('/settings/account');
  await expect(button(other, 'Change')).toBeVisible();

  await page.getByLabel('Handle').fill('lena.makes');
  await page.keyboard.press('Enter');
  await page.getByRole('dialog').getByLabel('Password').fill('hunter2hunter');
  const renewed = other.waitForResponse('**/auth/refresh');
  await button(page, 'Continue').click();
  await renewed;

  await button(other, 'Change').click();
  await expect(other.getByLabel('New password')).toBeVisible();
  await expect(other.getByLabel('Current password')).toHaveCount(0);
});

/** Thirty seconds without an answer, or the five of a second read, passed at once. */
const hurryLimits = (page: Page): Promise<void> =>
  page.addInitScript(() => {
    const real = AbortSignal.timeout.bind(AbortSignal);
    AbortSignal.timeout = (ms) => real(ms === 30_000 ? 1000 : ms === 5000 ? 1500 : ms);
  });

test('drops a deletion that is never answered, and takes the game for gone at the next try', async ({
  page,
}) => {
  await hurryLimits(page);
  await mockEditor(page);
  const account = await mockAccount(page, { password: 'hunter2hunter', recent: true });
  let lost = true;
  await page.route(projectRoute(), (route) => {
    if (route.request().method() !== 'DELETE' || !lost) {
      return route.fallback();
    }
    // Deleted, and the answer never comes back.
    lost = false;
    account.deletion = 404;
    return Promise.resolve();
  });
  await page.goto(editorUrl('game'));
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  const dialog = page.getByRole('dialog');
  const dropped = page.waitForEvent('requestfailed', (request) => request.method() === 'DELETE');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeDisabled();

  await dropped;
  await expect(page.getByText('Could not delete the game.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeEnabled();
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await expect(page).toHaveURL(/\/games$/);
});

for (const taken of [true, false]) {
  test(`gives up on a handle in time, ${taken ? 'and finds it was taken' : 'to be tried again'}`, async ({
    page,
  }) => {
    await hurryLimits(page);
    await mockAccount(page, { password: 'hunter2hunter', recent: true });
    let username = 'lena';
    let lost = true;
    await page.route('**/users/profile', async (route) => {
      if (route.request().method() === 'PATCH') {
        if (taken || !lost) {
          ({ username } = route.request().postDataJSON() as { username: string });
        }
        if (lost) {
          lost = false;
          return;
        }
        return route.fulfill({ json: {} });
      }
      return route.fulfill({
        json: { id: uuidOf(1), email: 'a@x', username, nickname: 'Lena', role: 'User' },
      });
    });
    await page.goto('/settings/account');
    const handle = page.getByLabel('Handle');
    await handle.fill('lena.makes');
    await handle.press('Enter');
    await expect(handle).toBeDisabled();

    if (taken) {
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    } else {
      await expect(page.getByText('Could not save that. Nothing changed.')).toBeVisible();
      await expect(handle).toHaveValue('lena');
      await handle.fill('lena.makes');
      await handle.press('Enter');
      await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    }
    await expect(handle).toHaveValue('lena.makes');
    await expect(handle).toBeEnabled();
  });
}

test('holds the handle while it reads the profile again, and not for ever', async ({ page }) => {
  await hurryLimits(page);
  await mockAccount(page, { password: 'hunter2hunter', recent: true });
  let silent = false;
  let read = 0;
  await page.route('**/users/profile', (route) => {
    if (route.request().method() === 'PATCH') {
      silent = true;
      return Promise.resolve();
    }
    read += silent ? 1 : 0;
    return silent ? Promise.resolve() : route.fallback();
  });
  await page.goto('/settings/account');
  const handle = page.getByLabel('Handle');
  await handle.fill('lena.makes');
  await handle.press('Enter');

  await expect.poll(() => read).toBe(1);
  // Typed now, it would be written over by what the read answers.
  await expect(handle).toBeDisabled();
  await expect(page.getByText('Could not save that.')).toHaveCount(0);

  await expect(page.getByText('Could not save that. Nothing changed.')).toBeVisible();
  await expect(handle).toBeEnabled();
  await expect(handle).toHaveValue('lena');
});
