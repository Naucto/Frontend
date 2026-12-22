import { uuidOf } from '../packages/api-client/testing';
import { expect, type Page, test } from './fixtures';
import { answer, mockSignedIn } from './mocks/session';

const LOUIS = { id: 7, username: 'louis', nickname: 'Louis' };

test.describe('friends', () => {
  test.beforeEach(async ({ page }) => {
    await mockSignedIn(page);
    // The page and the API share the path, so only the API's request is answered here.
    await page.route('**/friends', (route) =>
      route.request().resourceType() === 'document' ? route.fallback() : answer(200, [])(route),
    );
    await page.route('**/friends/recent-players', answer(200, []));
    await page.route('**/users/public/search?*', answer(200, { data: [LOUIS], total: 1 }));
  });

  test('add friend finds a person with the people search and asks them', async ({ page }) => {
    const sent: unknown[] = [];
    await page.route('**/friends/requests', (route) => {
      if (route.request().method() === 'POST') {
        sent.push(route.request().postDataJSON());
        return answer(201, {})(route);
      }
      return answer(200, [])(route);
    });

    await page.goto('/friends');
    await page.getByRole('button', { name: 'Add friend' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').fill('lou');
    await dialog.getByRole('option', { name: /louis/ }).click();

    await expect(page.getByText('Request sent')).toBeVisible();
    await expect(dialog).toBeHidden();
    expect(sent).toEqual([{ userId: LOUIS.id }]);
  });

  test('add friend opens with the caret in the search', async ({ page }) => {
    await page.route('**/friends/requests', answer(200, []));

    await page.goto('/friends');
    await page.getByRole('button', { name: 'Add friend' }).first().click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('combobox')).toBeFocused();
    await page.keyboard.type('lou');
    await expect(dialog.getByRole('option', { name: /louis/ })).toBeVisible();
  });

  test('a refused request says why and leaves the search open', async ({ page }) => {
    await page.route('**/friends/requests', (route) =>
      route.request().method() === 'POST'
        ? answer(409, { statusCode: 409, message: 'Friend request already sent' })(route)
        : answer(200, [])(route),
    );

    await page.goto('/friends');
    await page.getByRole('button', { name: 'Add friend' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('combobox').fill('lou');
    await dialog.getByRole('option', { name: /louis/ }).click();

    await expect(page.getByText('Friend request already sent')).toBeVisible();
    await expect(dialog.getByRole('combobox')).toBeVisible();
  });
});

test.describe('removing a friend', () => {
  const since = '2026-02-01T10:00:00.000Z';
  const JUNO = { id: uuidOf(11), username: 'juno', nickname: 'Juno', since };
  const TILDE = { id: uuidOf(15), username: 'tilde', nickname: 'Tilde', since };

  /** A server that forgets a friend once asked to, and answers the removal with `status`. */
  async function mockFriends(page: Page, status = 204): Promise<string[]> {
    let friends = [JUNO, TILDE];
    const removed: string[] = [];
    await mockSignedIn(page);
    await page.route('**/friends', (route) =>
      route.request().resourceType() === 'document'
        ? route.fallback()
        : answer(200, friends)(route),
    );
    await page.route('**/friends/recent-players', answer(200, []));
    await page.route('**/friends/requests', answer(200, []));
    await page.route(
      '**/presence/friends',
      answer(200, [
        {
          userId: JUNO.id,
          username: JUNO.username,
          nickname: JUNO.nickname,
          kind: 'HOSTING',
          releaseId: uuidOf(90),
          projectId: uuidOf(90),
          sessionId: 'room',
          title: 'Puyo Tsu',
          coverUrl: null,
          players: 1,
          maxPlayers: 2,
          joinable: true,
          since,
        },
      ]),
    );
    await page.route(/\/friends\/[0-9a-f-]{36}$/, (route) => {
      if (route.request().method() !== 'DELETE') {
        return route.fallback();
      }
      const id = route.request().url().split('/').pop() ?? '';
      removed.push(id);
      if (status !== 204) {
        return answer(status, { statusCode: status, message: 'boom' })(route);
      }
      friends = friends.filter((friend) => friend.id !== id);
      return route.fulfill({ status });
    });
    return removed;
  }

  test('from the menu of an online friend, with the keyboard alone', async ({ page }) => {
    const removed = await mockFriends(page);
    await page.goto('/friends');
    const more = page.getByRole('button', { name: 'More about Juno' });
    await more.focus();

    await page.keyboard.press('Enter');
    const entry = page.getByRole('dialog', { name: 'Juno' }).getByRole('button');
    await expect(entry).toHaveText('Remove friend');
    await expect(entry).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(entry).toBeHidden();
    await expect(more).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(entry).toBeFocused();
    await page.keyboard.press('Enter');
    const question = page.getByRole('dialog', { name: 'Remove Juno?' });
    await expect(question).toContainText('Juno leaves your friends, and you leave theirs.');
    await expect(question.getByText('Remove friend')).toHaveCount(0);
    // Backing out hands the focus back to the dots.
    await page.keyboard.press('Escape');
    await expect(question).toBeHidden();
    await expect(more).toBeFocused();
    expect(removed).toEqual([]);

    await page.keyboard.press('Enter');
    await expect(entry).toBeFocused();
    await page.keyboard.press('Enter');
    await question.getByRole('button', { name: 'Remove' }).press('Enter');

    await expect(page.getByText('Juno is no longer your friend')).toBeVisible();
    await expect(more).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeFocused();
    await expect(page.getByRole('radio', { name: 'All 1' })).toBeVisible();
    await expect(page).toHaveURL(/\/friends$/);
    expect(removed).toEqual([JUNO.id]);
  });

  test('from the card of an offline friend, which still opens their profile', async ({ page }) => {
    const removed = await mockFriends(page);
    await page.goto('/friends');
    await page.getByRole('radio', { name: 'All 2' }).click();
    await expect(page.getByRole('link', { name: /Tilde/ })).toHaveAttribute('href', '/u/tilde');
    await expect(page.getByText('Friends since Feb 2026')).toBeVisible();

    await page.getByRole('button', { name: 'More about Tilde' }).click();
    await page.getByRole('button', { name: 'Remove friend' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();

    await expect(page.getByRole('link', { name: /Tilde/ })).toHaveCount(0);
    expect(removed).toEqual([TILDE.id]);
  });

  test('that fails says so and leaves the friend where they were', async ({ page }) => {
    await mockFriends(page, 500);
    await page.goto('/friends');
    await page.getByRole('button', { name: 'More about Juno' }).click();
    await page.getByRole('button', { name: 'Remove friend' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove' }).click();

    await expect(page.getByText('Could not remove Juno. Nothing changed.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Juno' })).toBeVisible();
  });

  test('on a phone the action stands under the name, at the full width of the card', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockFriends(page);
    await page.goto('/friends');
    const slot = page.getByRole('link', { name: 'Take the slot' });
    const more = page.getByRole('button', { name: 'More about Juno' });
    const [action, dots, name] = await Promise.all(
      [slot, more, page.getByRole('link', { name: 'Juno' })].map((control) =>
        control.evaluate((el) => {
          const { top, bottom, left, right } = el.getBoundingClientRect();
          return { top, bottom, left, right };
        }),
      ),
    );
    expect(action?.top).toBeGreaterThanOrEqual(Math.max(dots?.bottom ?? NaN, name?.bottom ?? NaN));
    expect(action?.right).toBeCloseTo(dots?.right ?? NaN, 0);
    expect(action?.left).toBeLessThan(name?.left ?? NaN);
  });
});
