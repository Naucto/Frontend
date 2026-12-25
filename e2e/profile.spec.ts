import { readFileSync } from 'node:fs';

import { expect, type Page, test } from './fixtures';
import { ADA, ALEXIS, by, mockCollections } from './mocks/collections';
import { hubGame } from './mocks/hub';
import { answer, mockSignedIn } from './mocks/session';

const BANNER = readFileSync(new URL('./mocks/banner.png', import.meta.url));

/** Ada's profile and her shelves: two games of her own, one liked, nothing else. */
async function mockAda(page: Page, banner: boolean): Promise<void> {
  await page.route(
    '**/users/public/username/ada/profile',
    answer(200, {
      data: {
        ...ADA,
        nickname: null,
        description: 'Makes small games about tides.',
        createdAt: '2026-01-01T00:00:00.000Z',
        profileImageUrl: null,
        backgroundImageUrl: banner ? '/e2e/banner.png' : null,
      },
    }),
  );
  await page.route('**/e2e/banner.png', (route) =>
    route.fulfill({ contentType: 'image/png', body: BANNER }),
  );
  await page.route(
    new RegExp(`/users/public/${ADA.id}/published-games`),
    answer(200, [hubGame(11, 'Hightide'), hubGame(12, 'Frog Hop')]),
  );
  await page.route(
    `**/users/public/${ADA.id}/likes`,
    answer(200, [hubGame(13, 'Pong Royale', by(ALEXIS))]),
  );
  await page.route(`**/users/public/${ADA.id}/collaborations`, answer(200, []));
  await page.route(`**/users/public/${ADA.id}/remixes`, answer(200, []));
  await page.route(`**/users/${ADA.id}/friendship`, answer(200, { status: 'NONE' }));
  await mockCollections(page, []);
}

/**
 * How many colours a dithered canvas holds over 100 rows: from its own top, or from where the
 * page's content starts.
 */
const coloursOf = (page: Page, selector: string, from: 'top' | 'root'): Promise<number> =>
  page.locator(`${selector} canvas`).evaluate((canvas: HTMLCanvasElement, from) => {
    const root = document.querySelector('[data-testid="profile-root"]');
    const context = canvas.getContext('2d');
    if (!canvas.width || !root || !context) {
      return 0;
    }
    const row = from === 'root' ? Math.round(root.getBoundingClientRect().top / 3) : 0;
    const { data } = context.getImageData(0, row, canvas.width, 100);
    const seen = new Set<string>();
    for (let i = 0; i < data.length; i += 4) {
      seen.add(`${String(data[i])},${String(data[i + 1])},${String(data[i + 2])}`);
    }
    return seen.size;
  }, from);

/** How far the banner's top is from the top of the page's own content. */
const bannerOffset = (page: Page): Promise<number> =>
  page.evaluate(() => {
    const banner = document.querySelector('nc-dither-banner');
    const root = document.querySelector('[data-testid="profile-root"]');
    return (banner?.getBoundingClientRect().top ?? NaN) - (root?.getBoundingClientRect().top ?? 0);
  });

test.describe('a profile', () => {
  test('stands on its banner, and on the colours of its disks without one', async ({ page }) => {
    await page.route('**/auth/refresh', answer(401, {}));
    await mockAda(page, true);
    await page.goto('/u/ada');
    await expect(page.getByRole('heading', { level: 1, name: 'ada' })).toBeVisible();
    await expect(page).toHaveTitle('ada — Naucto');
    await expect.poll(() => coloursOf(page, 'nc-dither-banner', 'top')).toBeGreaterThan(4);
    // The banner stands in the page, so it scrolls with it rather than being drawn after it.
    expect(await bannerOffset(page)).toBe(0);
    await page.evaluate(() => {
      window.scrollBy(0, 120);
    });
    expect(await bannerOffset(page)).toBe(0);

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await page.route('**/auth/refresh', answer(401, {}));
    await mockAda(page, false);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'ada' })).toBeVisible();
    // Without a banner the ground takes the colours of the person's disks, not the bare page.
    await expect.poll(() => coloursOf(page, 'nc-dither-backdrop', 'root')).toBeGreaterThan(1);
    expect(await coloursOf(page, 'nc-dither-banner', 'top')).toBe(0);
  });

  test('is titled by its absence when nobody has that name', async ({ page }) => {
    await page.route('**/auth/refresh', answer(401, {}));
    await page.route('**/users/**', answer(404, { statusCode: 404 }));
    await page.goto('/u/nobody');

    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No such person.');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  });

  test('shows each kind of game on a shelf of its own, and no shelf for an empty one', async ({
    page,
  }) => {
    await page.route('**/auth/refresh', answer(401, {}));
    await mockAda(page, false);
    await page.goto('/u/ada');

    await expect(page.locator('[data-shelf="games"]').getByRole('link')).toHaveCount(2);
    await expect(page.locator('[data-shelf="liked"]').getByRole('link')).toHaveCount(1);
    await expect(page.locator('[data-shelf="collabs"]')).toHaveCount(0);
    await expect(page.locator('[data-shelf="remixes"]')).toHaveCount(0);
    await expect(page.getByRole('radio')).toHaveCount(0);

    await expect(page.getByText('Joined 2026')).toBeVisible();
    const handle = page.getByText('@ada', { exact: true });
    expect(await handle.evaluate((el) => getComputedStyle(el).fontFamily)).toContain(
      'HD44780 Mono',
    );
  });

  test('gives its owner the banner to set, then to change or remove, and no colour to pick', async ({
    page,
  }) => {
    await mockSignedIn(page, ADA);
    await mockAda(page, false);
    await page.goto('/u/ada');

    await expect(page.getByText('Colour', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Remove the banner' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Set a banner' }).click();
    await expect(page.getByRole('dialog')).toContainText('Profile banner');
    await page.keyboard.press('Escape');

    await page.unrouteAll({ behavior: 'ignoreErrors' });
    await mockSignedIn(page, ADA);
    await mockAda(page, true);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Change banner' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Remove the banner' })).toBeVisible();
    const boxes = await Promise.all(
      [
        page.getByRole('link', { name: 'Settings' }),
        page.getByRole('button', { name: 'Change banner' }),
        page.getByRole('button', { name: 'Remove the banner' }),
      ].map((control) =>
        control.evaluate((el) => {
          const { top, height } = el.getBoundingClientRect();
          return { top, height };
        }),
      ),
    );
    expect(new Set(boxes.map(({ top, height }) => `${String(top)} ${String(height)}`)).size).toBe(
      1,
    );
  });

  test('of a friend takes them off, and offers to add them again', async ({ page }) => {
    const calls: string[] = [];
    let removal = 500;
    await mockSignedIn(page, ALEXIS);
    await mockAda(page, false);
    await page.route(`**/users/${ADA.id}/friendship`, answer(200, { status: 'FRIENDS' }));
    await page.route(`**/friends/${ADA.id}`, (route) => {
      calls.push(route.request().method());
      return removal === 204 ? route.fulfill({ status: 204 }) : answer(removal, {})(route);
    });
    await page.goto('/u/ada');
    const remove = page.getByRole('button', { name: 'Remove friend' });
    const confirm = page
      .getByRole('dialog', { name: 'Remove ada?' })
      .getByRole('button', { name: 'Remove' });

    await remove.click();
    await confirm.click();
    await expect(page.getByText('Could not remove ada. Nothing changed.')).toBeVisible();
    await expect(remove).toBeVisible();

    removal = 204;
    await remove.click();
    await confirm.click();
    await expect(page.getByText('ada is no longer your friend')).toBeVisible();
    await expect(remove).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add friend' })).toBeEnabled();
    await expect(page.getByRole('heading', { level: 1, name: 'ada' })).toBeFocused();
    await expect(page).toHaveURL(/\/u\/ada$/);
    expect(calls).toEqual(['DELETE', 'DELETE']);
  });
});
