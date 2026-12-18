import { uuidOf } from '../packages/api-client/testing';
import { expect, test } from './fixtures';
import { mockSignedIn } from './mocks/session';

test('a game made from a cold load is named in words, not by a catalogue key', async ({ page }) => {
  await mockSignedIn(page);
  // Held back, so the page is up before the catalogue is.
  await page.route('**/i18n/en.json*', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 300));
    await route.continue();
  });
  const names: unknown[] = [];
  await page.route('**/projects', (route) => {
    names.push((route.request().postDataJSON() as { name: unknown }).name);
    return route.fulfill({ status: 201, json: { id: uuidOf(9) } });
  });

  await page.goto('/games/new');

  await expect.poll(() => names).toEqual(['Untitled game']);
});

test('a game that could not be made is the title of the page', async ({ page }) => {
  await mockSignedIn(page);
  await page.route('**/projects', (route) => route.fulfill({ status: 500, json: {} }));

  await page.goto('/games/new');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Could not create a new game');
});
