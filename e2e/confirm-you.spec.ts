import type { Page } from '@playwright/test';

import { expect as expectSoon, test } from './fixtures';
import { mockAccount } from './mocks/account';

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

test('deletes an account that has only GitHub in the one dialog, once GitHub said who this is', async ({
  page,
}) => {
  const account = await mockAccount(page, { links: [['github', 'lena']] });
  await page.goto('/settings/account');
  await button(page, 'Delete').click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();

  // The window closed by hand leaves the question where it was.
  await button(page, 'Continue with GitHub').click();
  await expect(button(page, 'Continue with GitHub')).toBeEnabled();
  expect(account.took).toEqual([]);

  account.picks = 'lena';
  await button(page, 'Continue with GitHub').click();
  await expect(page).toHaveURL(/\/hub/);
  expect(account.took).toEqual(['account deleted']);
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
