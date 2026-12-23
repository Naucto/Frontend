import type { Page } from '@playwright/test';

import { uuidOf } from '../packages/api-client/testing';
import { editorUrl, mockEditor, projectRoute } from './editor-mocks';
import { expect, test } from './fixtures';
import { PLAY, release, serveGame } from './mocks/game';
import { FEED, hubGame, mockHub, mockProjects } from './mocks/hub';
import { mockModeration } from './mocks/moderation';
import { answer, mockSignedIn } from './mocks/session';

const since = '2026-02-01T10:00:00.000Z';
const JUNO = { id: uuidOf(11), username: 'juno', nickname: 'Juno' };
const TILDE = { id: uuidOf(15), username: 'tilde', nickname: 'Tilde' };
const MOSS = { id: uuidOf(21), username: 'moss', nickname: 'Moss' };
const PEOPLE = [JUNO, TILDE, MOSS];

interface People {
  /** Everything asked of the block routes, in order. */
  calls: string[];
  /** What a block is answered with. */
  status: number;
  blocked: string[];
}

/** A server where Juno and Tilde are friends, Moss was played with, and a block hides whoever it says. */
async function mockPeople(page: Page, blocked: readonly string[] = []): Promise<People> {
  const people: People = { calls: [], status: 204, blocked: [...blocked] };
  const seen = <T extends { id: string }>(all: T[]): T[] =>
    all.filter(({ id }) => !people.blocked.includes(id));
  await mockSignedIn(page);
  await mockModeration(page);
  await page.route('**/friends', (route) =>
    route.request().resourceType() === 'document'
      ? route.fallback()
      : answer(200, seen([JUNO, TILDE].map((friend) => ({ ...friend, since }))))(route),
  );
  await page.route('**/friends/requests', answer(200, []));
  await page.route('**/friends/recent-players', (route) =>
    answer(200, seen([{ ...MOSS, game: 'Neon Rush', playedAt: since, friend: false }]))(route),
  );
  await page.route('**/users/public/search?*', (route) => {
    const data = seen(PEOPLE);
    return answer(200, { data, total: data.length })(route);
  });
  await page.route('**/users/public/username/*/profile', (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-2);
    const person = PEOPLE.find(({ username }) => username === name);
    return answer(200, { data: { ...person, description: null, createdAt: since } })(route);
  });
  await page.route('**/users/*/friendship', (route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    const status = id === MOSS.id ? 'NONE' : 'FRIENDS';
    return answer(200, { status: people.blocked.includes(id) ? 'BLOCKED' : status })(route);
  });
  await page.route(/\/blocks(\/|\?|$)/, (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'GET') {
      const page = Number(url.searchParams.get('page') ?? 1);
      const all = people.blocked.map((id) => ({
        ...(PEOPLE.find((person) => person.id === id) ?? { id, username: id.slice(-3) }),
        since,
      }));
      return answer(200, {
        people: all.slice((page - 1) * 20, page * 20),
        total: all.length,
        page,
        limit: 20,
      })(route);
    }
    const id = url.pathname.split('/').at(-1) ?? '';
    people.calls.push(`${request.method()} ${id}`);
    if (request.method() === 'DELETE') {
      people.blocked = people.blocked.filter((each) => each !== id);
      return route.fulfill({ status: 204 });
    }
    if (people.status === 204 && !people.blocked.includes(id)) {
      people.blocked.unshift(id);
    }
    return people.status === 204
      ? route.fulfill({ status: 204 })
      : answer(people.status, { statusCode: people.status, message: 'boom' })(route);
  });
  return people;
}

/** From the dots beside a name to the answer of the question. */
async function block(page: Page, name: string): Promise<void> {
  await page.getByRole('button', { name: `More about ${name}` }).click();
  await page.getByRole('button', { name: 'Block', exact: true }).click();
  await page
    .getByRole('dialog', { name: `Block ${name}?` })
    .getByRole('button', { name: 'Block' })
    .click();
}

test.describe('blocking', () => {
  test('a friend from their card with the keyboard alone, and back', async ({ page }) => {
    const people = await mockPeople(page);
    await page.goto('/friends');
    const more = page.getByRole('button', { name: 'More about Juno' });
    const question = page.getByRole('dialog', { name: 'Block Juno?' });
    const ask = async (): Promise<void> => {
      await more.focus();
      await page.keyboard.press('Enter');
      await expect(page.getByRole('button', { name: 'Remove friend' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: 'Block', exact: true })).toBeFocused();
      await page.keyboard.press('Enter');
    };

    await ask();
    await expect(question).toContainText('Juno is not told about the block.');
    await page.keyboard.press('Escape');
    await expect(more).toBeFocused();
    expect(people.calls).toEqual([]);

    await ask();
    await question.getByRole('button', { name: 'Block' }).press('Enter');
    await expect(page.getByText('Juno is blocked')).toBeVisible();
    await expect(more).toHaveCount(0);
    await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeFocused();
    await expect(page.getByRole('radio', { name: 'All 1' })).toBeVisible();
    await expect(page).toHaveURL(/\/friends$/);

    await page.getByRole('radio', { name: 'Blocked 1' }).click();
    await expect(page.getByRole('link', { name: 'Juno' })).toHaveAttribute('href', '/u/juno');
    await expect(page.getByText('Blocked since Feb 2026')).toBeVisible();
    await page.getByRole('button', { name: 'Unblock Juno' }).press('Enter');
    await expect(page.getByText('Juno is unblocked')).toBeVisible();
    await expect(page.getByText('You have not blocked anybody.')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Friends' })).toBeFocused();
    await page.getByRole('radio', { name: 'All 2' }).click();
    await expect(more).toBeVisible();
    expect(people.calls).toEqual([`PUT ${JUNO.id}`, `DELETE ${JUNO.id}`]);
  });

  test('someone played with, who is no friend', async ({ page }) => {
    const people = await mockPeople(page);
    await page.goto('/friends');
    await page.getByRole('button', { name: 'More about Moss' }).click();
    await expect(page.getByRole('button', { name: 'Remove friend' })).toHaveCount(0);
    await page.keyboard.press('Escape');

    await block(page, 'Moss');
    await expect(page.getByRole('button', { name: 'More about Moss' })).toHaveCount(0);
    await page.getByRole('radio', { name: 'Blocked 1' }).click();
    await expect(page.getByRole('button', { name: 'Unblock Moss' })).toBeVisible();
    expect(people.calls).toEqual([`PUT ${MOSS.id}`]);
  });

  test('from a profile, which then offers to unblock and nothing else', async ({ page }) => {
    await mockPeople(page);
    await page.goto('/u/moss');
    await expect(page.getByRole('button', { name: 'Add friend' })).toBeVisible();
    await block(page, 'Moss');

    await expect(page.getByText('Moss is blocked')).toBeVisible();
    // Nothing else says they are blocked, so the button says who it is about.
    const unblock = page.getByRole('button', { name: 'Unblock Moss', exact: true });
    await expect(unblock).toBeVisible();
    await expect(page.locator('nc-chip', { hasText: 'Blocked' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Add friend' })).toHaveCount(0);
    await expect(page).toHaveURL(/\/u\/moss$/);
    await page.getByRole('button', { name: 'More about Moss' }).click();
    const entries = page.getByRole('dialog', { name: 'Moss' }).getByRole('button');
    await expect(entries).toHaveText(['Report profile']);
    await page.keyboard.press('Escape');

    await unblock.click();
    await expect(page.getByText('Moss is unblocked')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Add friend' })).toBeEnabled();
    await expect(page.getByRole('heading', { level: 1, name: 'Moss' })).toBeFocused();
  });

  test('from a comment or a reply, which takes the whole thread away, and gives it back', async ({
    page,
  }) => {
    const people = await mockPeople(page);
    const read: string[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith('/e2e/game.bin')) {
        read.push(request.url());
      }
    });
    await serveGame(page, 'function _draw() gfx.cls(1) end');
    await mockSignedIn(page);
    interface Said {
      author: { id: string };
      replies: Said[];
      [field: string]: unknown;
    }
    const said = (
      number: number,
      author: { id: string },
      content: string,
      replies: Said[] = [],
    ): Said => ({
      id: uuidOf(number),
      content,
      createdAt: since,
      projectId: release.id,
      author,
      deleted: false,
      replies,
    });
    await page.route(`**/projects/${release.id}/comments**`, (route) => {
      const shown = (all: Said[]): Said[] =>
        all
          .filter(({ author }) => !people.blocked.includes(author.id))
          .map((entry) => ({ ...entry, replies: shown(entry.replies) }));
      const threads = shown([
        said(41, MOSS, 'Third level is broken', [said(42, JUNO, 'It is not')]),
        said(43, TILDE, 'Finished it twice', [said(44, MOSS, 'Sure you did')]),
      ]);
      return answer(200, { comments: threads, total: threads.length, page: 1, limit: 20 })(route);
    });
    await page.goto(PLAY);
    const comments = page.locator('nc-comments');
    const title = comments.getByRole('heading', { name: 'Comments' });
    await expect(comments.locator('nc-chip').first()).toHaveText('2');
    await expect(comments.getByRole('button', { name: 'Report' })).toHaveCount(0);

    // From the reply, with the keyboard alone.
    await comments.getByRole('button', { name: 'More about Moss' }).last().focus();
    await page.keyboard.press('Enter');
    const entries = page.getByRole('dialog', { name: 'Moss' }).getByRole('button');
    await expect(entries).toHaveText(['Block', 'Report']);
    await expect(entries.first()).toBeFocused();
    await page.keyboard.press('Enter');
    await page.getByRole('dialog').getByRole('button', { name: 'Block' }).press('Enter');

    await expect(page.getByText('Moss is blocked')).toBeVisible();
    await expect(title).toBeFocused();
    await expect(comments).not.toContainText('Third level is broken');
    await expect(comments).not.toContainText('It is not');
    await expect(comments).not.toContainText('Sure you did');
    await expect(comments).toContainText('Finished it twice');
    await expect(comments.locator('nc-chip').first()).toHaveText('1');
    await expect(page).toHaveURL(new RegExp(`${PLAY}$`));
    expect(read).toHaveLength(1);

    await page.goto('/u/moss');
    await page.getByRole('button', { name: 'Unblock Moss' }).click();
    await expect(page.getByRole('button', { name: 'Add friend' })).toBeVisible();
    await page.goto(PLAY);
    await expect(comments).toContainText('It is not');
    await expect(comments.locator('nc-chip').first()).toHaveText('2');
  });

  test('that fails says so and leaves everything where it was', async ({ page }) => {
    const people = await mockPeople(page);
    people.status = 404;
    await page.goto('/friends');
    await block(page, 'Juno');
    await expect(page.getByText('Could not block Juno. Try again later.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Juno' })).toBeVisible();

    people.status = 500;
    await page.getByRole('button', { name: 'Dismiss' }).click();
    await block(page, 'Juno');
    await expect(page.getByText('Could not block Juno. Try again later.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Juno' })).toBeVisible();

    people.status = 429;
    await block(page, 'Juno');
    await expect(page.getByText('You blocked a lot of people in a minute.')).toBeVisible();
    await expect(page.getByRole('radio', { name: 'Blocked 0' })).toBeVisible();
  });

  test('forgets the person on the screens left behind, before they are read again', async ({
    page,
  }) => {
    const people = await mockPeople(page);
    await mockProjects(page);
    await mockHub(page);
    /** Holds back what is asked after the block, so that only what was remembered could show. */
    let late: Promise<void> | null = null;
    const byMoss = hubGame(5, 'Moss Garden', { creator: MOSS, userId: MOSS.id });
    await page.route('**/hub', async (route) => {
      if (route.request().resourceType() === 'document') {
        return route.fallback();
      }
      await late;
      const hero = people.blocked.length ? FEED.hero : [{ reason: 'TRENDING', game: byMoss }];
      return answer(200, { ...FEED, hero })(route);
    });
    const hero = page.getByText('Moss Garden').first();
    const search = page.getByRole('combobox', { name: /search/i });

    await page.goto('/hub');
    await expect(hero).toBeVisible();
    await search.fill('mos');
    await expect(page.getByRole('option', { name: /moss/i }).first()).toBeVisible();
    await page.keyboard.press('Escape');
    await page.getByRole('link', { name: 'Friends' }).first().click();
    let release = (): void => undefined;
    late = new Promise((resolve) => {
      release = resolve;
    });
    await block(page, 'Moss');
    await expect(page.getByRole('button', { name: 'More about Moss' })).toHaveCount(0);

    await page.getByRole('link', { name: 'Hub' }).first().click();
    await expect(page).toHaveURL(/\/hub$/);
    await page.waitForTimeout(300);
    await expect(page.getByText('Moss Garden')).toHaveCount(0);
    release();
    await expect(page.getByText('Orbit Run').first()).toBeVisible();
    await search.fill('mos');
    await expect(page.getByRole('option', { name: /juno/i })).toBeVisible();
    await expect(page.getByRole('option', { name: /moss/i })).toHaveCount(0);
  });

  test('reaches the other tabs, and an open editor stays open with whoever works on it', async ({
    page,
    context,
  }) => {
    await mockPeople(page);
    await page.goto('/friends');
    const other = await context.newPage();
    const origin = new URL(page.url()).origin;
    await other.route(
      (url) => url.origin !== origin,
      (route) => route.fulfill({ status: 404, json: {} }),
    );
    const project = await mockEditor(other);
    let read = 0;
    await other.route(projectRoute(), (route) => {
      read += 1;
      return route.fulfill({
        json: { ...project, collaborators: [{ id: JUNO.id, username: 'juno' }] },
      });
    });
    await other.goto(editorUrl('game'));
    await other.getByRole('button', { name: 'Share' }).click();
    const share = other.getByRole('dialog', { name: 'Share' });
    await expect(share.getByText('juno')).toBeVisible();
    const before = read;

    await block(page, 'Juno');
    await expect(page.getByText('Juno is blocked')).toBeVisible();
    await expect.poll(() => read).toBeGreaterThan(before);
    await expect(share.getByText('juno')).toBeVisible();
  });

  test('pages through the people blocked, and steps back from a page left empty', async ({
    page,
  }) => {
    const others = Array.from({ length: 20 }, (_, i) => uuidOf(100 + i));
    await mockPeople(page, [...others, TILDE.id]);
    await page.goto('/friends');
    await page.getByRole('radio', { name: 'Blocked 21' }).click();
    await expect(page.getByRole('button', { name: /^Unblock / })).toHaveCount(20);
    await page.getByRole('button', { name: 'Next page' }).click();
    await page.getByRole('button', { name: 'Unblock Tilde' }).click();

    await expect(page.getByRole('radio', { name: 'Blocked 20' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Unblock / })).toHaveCount(20);
    await expect(page.getByRole('button', { name: 'Next page' })).toHaveCount(0);
  });

  test('is not there on a server that does not know it, and nothing else breaks', async ({
    page,
  }) => {
    await mockPeople(page);
    await page.route(/\/blocks(\/|\?|$)/, answer(404, { message: 'Cannot GET /blocks' }));
    await page.goto('/friends');
    await page.getByRole('radio', { name: 'All 2' }).click();
    await expect(page.getByRole('link', { name: /Tilde/ })).toBeVisible();
    await block(page, 'Juno');
    await expect(page.getByText('Could not block Juno. Try again later.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Juno' })).toBeVisible();
    await page.getByRole('radio', { name: 'Blocked', exact: true }).click();
    await expect(page.getByText('Could not load the people you blocked')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Try again' })).toBeVisible();
  });

  test('shows nothing to the person blocked: a friend, offline', async ({ page }) => {
    await mockPeople(page);
    await page.route('**/presence/friends', answer(200, []));
    await page.goto('/friends');
    await expect(page.getByRole('radio', { name: 'Online 0' })).toBeVisible();
    await expect(page.getByRole('link', { name: /Juno/ })).toContainText('Friends since Feb 2026');
    await expect(page.locator('main')).not.toContainText(/blocked (you|by)/i);

    await page.goto('/u/juno');
    await expect(page.getByRole('button', { name: 'Remove friend' })).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/block/i);
  });

  test('on a phone the action and its dots stay on one line, inside the screen', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await mockPeople(page, [MOSS.id]);
    await page.goto('/u/moss');
    const [unblock, dots] = await Promise.all(
      ['Unblock', 'More about Moss'].map((name) =>
        page.getByRole('button', { name }).evaluate((el) => {
          const { top, left, right } = el.getBoundingClientRect();
          return { top, left, right };
        }),
      ),
    );
    expect(dots?.top).toBe(unblock?.top);
    expect(dots?.left).toBeCloseTo(unblock?.right ?? NaN, 0);

    await page.goto('/friends');
    await page.getByRole('radio', { name: 'Blocked 1' }).click();
    await expect(page.getByRole('button', { name: 'Unblock Moss' })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
    ).toBeLessThanOrEqual(0);
  });
});
