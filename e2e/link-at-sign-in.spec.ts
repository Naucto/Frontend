import type { Page } from '@playwright/test';

import { expect as expectSoon, test } from './fixtures';
import { type MockAccount, mockAccount } from './mocks/account';

/** A provider's window loads the whole app to come back to, which a busy machine takes its time for. */
const expect = expectSoon.configure({ timeout: 15_000 });

const button = (page: Page, name: string): ReturnType<Page['getByRole']> =>
  page.getByRole('button', { name, exact: true });

test('links Microsoft by the password of the account that has the address', async ({ page }) => {
  const account = await mockAccount(page, {
    signedIn: false,
    password: 'hunter2hunter',
    picks: 'lena@outlook.com',
  });
  await page.goto('/sign-in?next=/settings/account');
  await button(page, 'Microsoft').click();

  await expect(page.getByRole('heading', { name: 'Is this you?' })).toBeVisible();
  await expect(page.getByText('lena.marchand@gmail.com')).toBeVisible();
  await expect(page.getByRole('button', { name: /continue with/i })).toHaveCount(0);
  await page.getByLabel('Password').fill('nope');
  await button(page, 'Sign in and link').click();
  await expect(page.getByText('Wrong password.')).toBeVisible();
  expect(account.took).toEqual([]);

  await page.getByLabel('Password').fill('hunter2hunter');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Microsoft is linked' })).toBeVisible();
  expect(account.took).toEqual(['linked microsoft']);
  await button(page, 'Continue').click();
  await expect(page).toHaveURL(/\/settings\/account/);
});

test('links GitHub, which left the page, through the Google account the person has', async ({
  page,
}) => {
  const account = await mockAccount(page, {
    signedIn: false,
    links: [['google', 'lena@gmail.com']],
    picks: 'lena',
  });
  await page.goto('/sign-in?next=/settings/account');
  await button(page, 'GitHub').click();

  await expect(page.getByRole('heading', { name: 'Is this you?' })).toBeVisible();
  // The token of the step is worth an account: no address holds it.
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fsettings%2Faccount$/);
  await expect(page.getByLabel('Password')).toHaveCount(0);

  account.picks = 'somebody.else@gmail.com';
  await button(page, 'Continue with Google').click();
  await expect(
    page.getByText('That Google account does not open this Naucto account.'),
  ).toBeVisible();

  account.picks = 'lena@gmail.com';
  await button(page, 'Continue with Google').click();
  await expect(page.getByRole('heading', { name: 'GitHub is linked' })).toBeVisible();
  expect(account.took).toEqual(['linked github']);
});

test('sends somebody who never had a password to set one, with their address', async ({ page }) => {
  await mockAccount(page, {
    signedIn: false,
    links: [['google', 'lena@gmail.com']],
    picks: 'lena@outlook.com',
  });
  await page.goto('/sign-in');
  await button(page, 'Microsoft').click();
  await button(page, 'Set a password instead').click();

  await expect(page.getByRole('heading', { name: 'Set a password' })).toBeVisible();
  await expect(page.getByLabel('Email')).toHaveValue('lena.marchand@gmail.com');
  await expect(page.getByLabel('Email')).toBeFocused();
});

test('goes back to signing in when the step was open too long', async ({ page }) => {
  await mockAccount(page, {
    signedIn: false,
    password: 'hunter2hunter',
    picks: 'lena@outlook.com',
    expired: true,
  });
  await page.goto('/sign-in');
  await button(page, 'Microsoft').click();
  await expect(page.getByRole('heading', { name: 'Is this you?' })).toBeVisible();
  await page.getByLabel('Password').fill('hunter2hunter');
  await button(page, 'Sign in and link').click();

  await expect(page.getByText('That took too long.')).toBeVisible();
  await expect(page.getByLabel('Email')).toBeVisible();
});

test('sends an account that was never confirmed to its inbox, once proven', async ({ page }) => {
  await mockAccount(page, {
    signedIn: false,
    password: 'hunter2hunter',
    picks: 'lena@outlook.com',
    standing: 'unconfirmed',
  });
  await page.goto('/sign-in');
  await button(page, 'Microsoft').click();
  await expect(page.getByRole('heading', { name: 'Is this you?' })).toBeVisible();
  await page.getByLabel('Password').fill('hunter2hunter');
  await button(page, 'Sign in and link').click();

  await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
  await expect(button(page, 'Send the link again')).toBeEnabled();
});

test('tells a suspended account why it links nothing, and leaves the step', async ({ page }) => {
  const account = await mockAccount(page, {
    signedIn: false,
    links: [['google', 'lena@gmail.com']],
    picks: 'lena@outlook.com',
    standing: 'suspended',
  });
  await page.goto('/sign-in');
  await button(page, 'Microsoft').click();
  await expect(page.getByRole('heading', { name: 'Is this you?' })).toBeVisible();
  account.picks = 'lena@gmail.com';
  await button(page, 'Continue with Google').click();

  await expect(
    page.getByText('Your account is suspended, so this is not available for now.'),
  ).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Is this you?' })).toBeVisible();
  expect(account.took).toEqual([]);
});

test('takes the step from the sign-in it just made, and from nothing planted', async ({ page }) => {
  await mockAccount(page, {
    signedIn: false,
    password: 'hunter2hunter',
    picks: 'lena@outlook.com',
  });
  const planted = {
    code: 'ACCOUNT_LINK_REQUIRED',
    provider: 'microsoft',
    email: 'lena.marchand@gmail.com',
    methods: ['password'],
    pendingLink: 'planted',
  };
  await page.addInitScript((body) => {
    for (const storage of [localStorage, sessionStorage]) {
      for (const key of ['pendingLink', 'naucto.pendingLink', 'naucto.oauth.refusal']) {
        storage.setItem(key, JSON.stringify(body));
      }
    }
  }, planted);
  const step = page.getByRole('heading', { name: 'Is this you?' });

  await page.goto(
    `/sign-in?pendingLink=planted&provider=microsoft&email=${planted.email}&methods=password`,
  );
  await expect(page.getByLabel('Email')).toBeVisible();
  // A window of this origin posts what a popup would, with no attempt it answers.
  await page.evaluate((body) => {
    postMessage(
      {
        type: 'naucto:oauth:error',
        state: 'planted',
        error: 'no',
        refusal: { status: 409, body },
      },
      location.origin,
    );
  }, planted);
  await expect(step).toHaveCount(0);

  // Somebody else's way back from a provider: refused before its code is sent anywhere.
  let exchanged = 0;
  await page.route('**/auth/github', (route) => {
    exchanged += 1;
    return route.fulfill({ status: 409, json: planted });
  });
  await page.goto('/oauth/callback?code=planted&state=planted');
  await expect(page).toHaveURL(/\/sign-in$/);
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(step).toHaveCount(0);
  expect(exchanged).toBe(0);

  // Its own, which a reload forgets: it was kept nowhere.
  await button(page, 'Microsoft').click();
  await expect(step).toBeVisible();
  await page.reload();
  await expect(page.getByLabel('Email')).toBeVisible();
  await expect(step).toHaveCount(0);
});

for (const [name, provider] of [
  ['in a window', 'Microsoft'],
  ['that left the page', 'GitHub'],
] as const) {
  test(`tells a new account made ${name} to look in its inbox`, async ({ page }) => {
    await mockAccount(page, { signedIn: false, picks: 'lena', meets: 'nobody' });
    await page.goto('/sign-in');
    await button(page, provider).click();

    await expect(page.getByRole('heading', { name: 'Check your inbox' })).toBeVisible();
    await expect(page.getByText(/We sent a link to lena\.marchand@gmail\.com/)).toBeVisible();
    await expect(page.getByRole('button', { name: /send again in/i })).toBeDisabled();
  });
}

/** The step with Google's window open over it, which waits for a press on its Continue. */
async function googleOpenOverTheStep(
  page: Page,
  address: string,
  openForm: () => Promise<void> = () => Promise.resolve(),
): Promise<{ account: MockAccount; provider: Page; closed: Promise<unknown> }> {
  const account = await mockAccount(page, {
    signedIn: false,
    password: 'hunter2hunter',
    links: [['google', 'lena@gmail.com']],
    picks: 'lena@outlook.com',
  });
  await page.goto(address);
  await openForm();
  await button(page, 'Microsoft').click();
  await expect(page.getByRole('heading', { name: 'Is this you?' })).toBeVisible();
  account.picks = 'lena@gmail.com';
  account.waits = true;
  const opened = page.waitForEvent('popup');
  await button(page, 'Continue with Google').click();
  const provider = await opened;
  await expect(provider.getByRole('link', { name: 'Continue' })).toBeVisible();
  return { account, provider, closed: provider.waitForEvent('close') };
}

for (const [way, out] of [
  ['Back to sign in', 'Back to sign in'],
  ['Forgot your password', 'Forgot your password?'],
] as const) {
  test(`${way} closes the provider's window and links nothing`, async ({ page }) => {
    const { account, closed } = await googleOpenOverTheStep(page, '/sign-in');
    await button(page, out).click();

    await closed;
    await expect(page.getByLabel('Email')).toBeFocused();
    expect(account.took).toEqual([]);
  });
}

test("closing the dialog closes the provider's window and links nothing", async ({ page }) => {
  const { account, closed } = await googleOpenOverTheStep(page, '/hub', async () => {
    await page.getByRole('button', { name: 'Report a problem' }).last().click();
  });
  await page.keyboard.press('Escape');

  await closed;
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect(account.took).toEqual([]);
});

test("a password typed meanwhile links once, and closes the provider's window", async ({
  page,
}) => {
  const { account, closed } = await googleOpenOverTheStep(page, '/sign-in');
  await page.getByLabel('Password').fill('hunter2hunter');
  await button(page, 'Sign in and link').click();

  await closed;
  await expect(page.getByRole('heading', { name: 'Microsoft is linked' })).toBeVisible();
  expect(account.took).toEqual(['linked microsoft']);
});
