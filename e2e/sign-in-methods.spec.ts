import type { Page } from '@playwright/test';

import { expect as expectSoon, test } from './fixtures';
import { mockAccount } from './mocks/account';

/** A provider's window loads the whole app to come back to, which a busy machine takes its time for. */
const expect = expectSoon.configure({ timeout: 15_000 });

const button = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('button', { name, exact: true });

test('links a second Google account after the password, asked over the page', async ({ page }) => {
  const account = await mockAccount(page, {
    password: 'hunter2hunter',
    links: [['google', 'lena@gmail.com']],
    picks: 'studio@gmail.com',
  });
  await page.goto('/settings/account');
  await button(page, 'Link another Google account').click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: "Confirm it's you" })).toBeVisible();
  await dialog.getByLabel('Password').fill('nope');
  await button(page, 'Continue').click();
  await expect(dialog.getByText('Wrong password.')).toBeVisible();
  expect(account.took).toEqual([]);

  await dialog.getByLabel('Password').fill('hunter2hunter');
  await button(page, 'Continue').click();
  await expect(page.getByText('studio@gmail.com')).toBeVisible();
  await expect(button(page, 'Link another Google account')).toHaveCount(1);
  expect(account.took).toEqual(['linked studio@gmail.com']);
});

test('backing out of the question links nothing', async ({ page }) => {
  const account = await mockAccount(page, { password: 'hunter2hunter', picks: 'lena@outlook.com' });
  await page.goto('/settings/account');
  await button(page, 'Link Microsoft').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await expect(button(page, 'Link Microsoft')).toBeEnabled();
  expect(account.took).toEqual([]);
});

test('says when the account chosen opens another Naucto account', async ({ page }) => {
  await mockAccount(page, {
    password: 'hunter2hunter',
    recent: true,
    picks: 'lena@outlook.com',
    elsewhere: ['lena@outlook.com'],
  });
  await page.goto('/settings/account');
  await button(page, 'Link Microsoft').click();

  await expect(page.getByRole('heading', { name: 'Already linked elsewhere' })).toBeVisible();
  await button(page, 'OK').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('unlinks one of two Google accounts, and names the one that goes', async ({ page }) => {
  const account = await mockAccount(page, {
    password: 'hunter2hunter',
    links: [
      ['google', 'lena@gmail.com'],
      ['google', 'studio@gmail.com'],
    ],
  });
  await page.goto('/settings/account');
  await button(page, 'Unlink Google, studio@gmail.com').click();

  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('studio@gmail.com stops signing you in.')).toBeVisible();
  await expect(
    dialog.getByText('You can still use your password or lena@gmail.com.'),
  ).toBeVisible();
  await dialog.getByLabel('Password').fill('hunter2hunter');
  await dialog.getByRole('button', { name: 'Unlink' }).click();

  await expect(page.getByText('Google is unlinked')).toBeVisible();
  await expect(button(page, 'Unlink Google, studio@gmail.com')).toHaveCount(0);
  expect(account.took).toEqual(['unlinked studio@gmail.com']);
});

test('keeps the last way in', async ({ page }) => {
  await mockAccount(page, { links: [['google', 'lena@gmail.com']] });
  await page.goto('/settings/account');

  await expect(page.getByText(/^Google is your only way in\./)).toBeVisible();
  await expect(button(page, 'Unlink Google, lena@gmail.com')).toBeDisabled();
});

test('keeps the password within reach when the linked accounts cannot be read', async ({
  page,
}) => {
  await mockAccount(page, { password: 'hunter2hunter' });
  let answers = false;
  await page.route('**/auth/links', (route) =>
    answers ? route.fallback() : route.fulfill({ status: 404, json: {} }),
  );
  await page.goto('/settings/account');

  await expect(page.getByText('Could not read your linked accounts')).toBeVisible();
  await expect(button(page, 'Change')).toBeEnabled();
  answers = true;
  await button(page, 'Try again').click();
  await expect(button(page, 'Link Google')).toBeVisible();
});
