import type { Page } from '@playwright/test';

import { uuidOf } from '../packages/api-client/testing';
import { editorUrl, mockEditor, PROJECT_ID, projectRoute } from './editor-mocks';
import { expect, test } from './fixtures';
import { hubGame, mockHub, mockProjects } from './mocks/hub';
import { mockNotifications } from './mocks/notifications';
import { answer, mockSignedIn } from './mocks/session';

const ME = uuidOf(1);
const MOSS = { id: uuidOf(21), username: 'moss', nickname: 'Moss' };
const VEX = { id: uuidOf(22), username: 'vex', nickname: 'Vex' };
const PEOPLE = [MOSS, VEX];
const JOIN = `POST /work-sessions/join/${PROJECT_ID}`;

interface Room {
  /** Everything asked of the work session and of who is on the project, but who is in it. */
  sent: string[];
  /** Who the server says is in the session, or the status it refuses with. */
  inside: string[] | number;
  /** Those on the project whom the viewer blocked. */
  blocked: (typeof MOSS)[];
}

async function mockProfile(page: Page): Promise<void> {
  const data = { ...MOSS, description: null, createdAt: '2026-02-01T10:00:00.000Z' };
  await page.route('**/users/public/username/moss/profile', answer(200, { data }));
  await page.route(`**/users/${MOSS.id}/friendship`, answer(200, { status: 'NONE' }));
}

/** A project shared with Moss and Vex, whom the viewer blocked, from where they may be in it. */
async function mockShared(
  page: Page,
  inside: Room['inside'],
  { mine = false }: { mine?: boolean } = {},
): Promise<Room> {
  const room: Room = { sent: [], inside, blocked: PEOPLE };
  const project = await mockEditor(page);
  const creator = mine ? project.creator : { id: uuidOf(4), username: 'priax' };
  await mockHub(page);
  await mockProjects(page, [
    hubGame(7, project.name, { status: 'IN_PROGRESS', publishedAt: null, userId: ME, creator }),
  ]);
  await page.route('**/collections*', answer(200, []));
  await mockProfile(page);
  await page.route(projectRoute(), (route) =>
    route.request().method() === 'GET'
      ? answer(200, { ...project, creator, blockedMembers: room.blocked })(route)
      : route.fallback(),
  );
  await page.route(projectRoute('remove-collaborator'), (route) => {
    const { userId } = route.request().postDataJSON() as { userId: string };
    room.sent.push(`remove ${userId}`);
    room.blocked = room.blocked.filter(({ id }) => id !== userId);
    return answer(200, { ...project, creator })(route);
  });
  await page.route(/\/work-sessions\/(join|leave)\//, (route) => {
    room.sent.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
    return route.fallback();
  });
  await page.route(`**/work-sessions/info/${PROJECT_ID}`, (route) =>
    typeof room.inside === 'number'
      ? answer(room.inside, { message: 'boom' })(route)
      : answer(200, {
          users: room.inside,
          hostId: ME,
          project: PROJECT_ID,
          startedAt: '2026-12-01T00:00:00.000Z',
        })(route),
  );
  return room;
}

const card = (page: Page): ReturnType<Page['locator']> =>
  page.locator(`main a[href="/edit/${PROJECT_ID}"]`).first();
const question = (
  page: Page,
  name = 'Moss is in Platformer right now',
): ReturnType<Page['getByRole']> => page.getByRole('dialog', { name });
/** The others the editor shows in the session. */
const present = (page: Page): ReturnType<Page['locator']> =>
  page.getByRole('group', { name: 'In this work session' }).locator('nc-user-avatar');
const opened = async (page: Page): Promise<void> => {
  await expect(page.getByRole('button', { name: 'Share' })).toBeVisible();
};

async function anotherTab(page: Page): Promise<Page> {
  const other = await page.context().newPage();
  const origin = new URL(page.url()).origin;
  await other.route(
    (url) => url.origin !== origin,
    (route) => route.fulfill({ status: 404, json: {} }),
  );
  return other;
}

/** In a tab of their own, which y-webrtc joins to this one's room without a server. */
async function comeIn(page: Page, person: typeof MOSS): Promise<Page> {
  const other = await anotherTab(page);
  await mockEditor(other);
  await other.route(
    '**/users/profile',
    answer(200, { ...person, email: 'm@x', role: 'User', suspension: null }),
  );
  await other.goto(editorUrl('code'));
  await opened(other);
  return other;
}

test.describe('opening a project somebody blocked is in', () => {
  test('asks first, over the page it is opened from, and joins only on Open anyway', async ({
    page,
  }) => {
    const room = await mockShared(page, [MOSS.id]);
    await page.goto('/games');
    await card(page).click();
    await expect(question(page)).toContainText(
      'If you go in, they will see that you are here and what you work on.',
    );
    await expect(question(page).getByRole('button', { name: /^Remove/ })).toHaveCount(0);
    await expect(page).toHaveURL(/\/games$/);
    expect(room.sent).toEqual([]);

    await question(page).getByRole('button', { name: 'Open anyway' }).click();
    await opened(page);
    await expect(page).toHaveURL(new RegExp(`/edit/${PROJECT_ID}/`));
    expect(room.sent[0]).toBe(JOIN);

    // The tabs of the editor are one visit, and so is a page loaded again.
    await page.locator('nc-rail').getByRole('button', { name: 'Art' }).click();
    await expect(page).toHaveURL(/\/art$/);
    await page.reload();
    await opened(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    // Left for good, the next one asks again.
    await page.getByRole('link', { name: 'My games' }).click();
    await card(page).click();
    await expect(question(page)).toBeVisible();
  });

  test('stays where it was on Back, the cross, Escape and the backdrop, by keyboard too', async ({
    page,
  }) => {
    const room = await mockShared(page, [MOSS.id]);
    await page.goto('/games');
    const ways: (() => Promise<void>)[] = [
      () => question(page).getByRole('button', { name: 'Back' }).click(),
      () => question(page).getByRole('button', { name: 'Close' }).click(),
      () => page.keyboard.press('Escape'),
      () => page.mouse.click(5, 400),
    ];
    for (const leave of ways) {
      await card(page).focus();
      await page.keyboard.press('Enter');
      await expect(question(page).getByRole('button', { name: 'Close' })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(question(page).getByRole('link', { name: 'Moss' })).toBeFocused();
      await leave();
      await expect(question(page)).toHaveCount(0);
      await expect(card(page)).toBeFocused();
      await expect(page).toHaveURL(/\/games$/);
    }
    expect(room.sent).toEqual([]);
  });

  test('leads to the profile from the name, and not into the project', async ({ page }) => {
    const room = await mockShared(page, [MOSS.id]);
    await page.goto('/games');
    await card(page).click();
    await question(page).getByRole('link', { name: 'Moss' }).press('Enter');
    await expect(page).toHaveURL(/\/u\/moss$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.goto(editorUrl('code'));
    await question(page).getByRole('link', { name: 'Moss' }).click();
    await expect(page).toHaveURL(/\/u\/moss$/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(room.sent).toEqual([]);
  });

  test('asks again when the page is reloaded on the question', async ({ page }) => {
    const room = await mockShared(page, []);
    await page.goto('/hub');
    await page.goto(editorUrl('code'));
    await opened(page);
    // Left by a full page load and come back to, which is another visit.
    await page.goto('/privacy');
    room.inside = [MOSS.id];
    room.sent = [];
    await page.goBack();
    await expect(question(page)).toBeVisible();
    await page.reload();
    await expect(question(page)).toBeVisible();
    expect(room.sent).toEqual([]);
  });

  test('goes to the projects from Back when it was opened at its address', async ({ page }) => {
    const room = await mockShared(page, [MOSS.id]);
    await page.goto('/hub');
    await page.goto(editorUrl('code'));
    await question(page).getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/games$/);
    // The address that asked is not in the history to ask again.
    await page.goBack();
    await expect(page).toHaveURL(/\/hub$/);
    expect(room.sent).toEqual([]);
  });

  test('asks from the hub, the palette and a notification', async ({ page }) => {
    const room = await mockShared(page, [MOSS.id]);
    await mockNotifications(page, [
      {
        id: uuidOf(90),
        userId: ME,
        title: 'Added to a project',
        message: 'priax added you to Platformer',
        kind: 'COLLABORATOR_ADDED',
        data: { projectId: PROJECT_ID },
        read: false,
        createdAt: '2026-12-01T00:00:00.000Z',
      },
    ]);
    const turnBack = async (): Promise<void> => {
      await expect(question(page)).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(question(page)).toHaveCount(0);
      await expect(page).toHaveURL(/\/hub$/);
    };
    await page.goto('/hub');
    await card(page).click();
    await turnBack();

    await page.keyboard.press('ControlOrMeta+k');
    await page.getByRole('dialog').getByRole('option', { name: 'Platformer' }).click();
    await turnBack();

    await page.getByRole('button', { name: /^Notifications/ }).click();
    await page.getByText('priax added you to Platformer').click();
    await turnBack();
    expect(room.sent).toEqual([]);
  });

  test('asks nothing where nobody blocked is in it', async ({ page }) => {
    const room = await mockShared(page, [uuidOf(4)]);
    await page.goto('/games');
    await card(page).click();
    await opened(page);
    await page.getByRole('link', { name: 'My games' }).click();
    room.inside = 404;
    await card(page).click();
    await opened(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  test('says who may be in it when the server cannot tell, and still lets in', async ({ page }) => {
    const room = await mockShared(page, 500);
    await page.goto('/games');
    await card(page).click();
    const unsure = question(page, 'Moss and Vex may be in Platformer right now');
    await expect(unsure).toBeVisible();
    expect(room.sent).toEqual([]);
    await unsure.getByRole('button', { name: 'Open anyway' }).click();
    await opened(page);
  });

  test('removes them one by one from a project of one’s own, then opens it', async ({ page }) => {
    const room = await mockShared(page, [MOSS.id, VEX.id], { mine: true });
    await page.goto('/games');
    await card(page).click();
    const both = question(page, 'Moss and Vex are in Platformer right now');
    await expect(both.getByText('Told if you remove them')).toHaveCount(2);
    await both.getByRole('button', { name: 'Remove Moss' }).press('Enter');
    await expect(page.getByText('Removed Moss')).toBeVisible();
    await expect(both.getByRole('button', { name: 'Remove Vex' })).toBeFocused();
    expect(room.sent).toEqual([`remove ${MOSS.id}`]);

    await page.keyboard.press('Enter');
    await expect(page.getByText('Removed Vex')).toBeVisible();
    await opened(page);
    expect(room.sent.slice(0, 3)).toEqual([`remove ${MOSS.id}`, `remove ${VEX.id}`, JOIN]);
  });

  test('joins nothing in a window too narrow, and asks once it is wide enough', async ({
    page,
  }) => {
    const room = await mockShared(page, [MOSS.id]);
    await page.setViewportSize({ width: 1023, height: 800 });
    await page.goto('/games');
    await card(page).click();
    await expect(
      page.getByRole('heading', { name: 'The editor needs a bigger screen' }),
    ).toBeVisible();
    await expect(page).toHaveTitle(/Platformer/);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(room.sent).toEqual([]);

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(question(page)).toBeVisible();
    expect(room.sent).toEqual([]);
    await question(page).getByRole('button', { name: 'Back' }).click();
    await expect(page).toHaveURL(/\/games$/);
    expect(room.sent).toEqual([]);
  });
});

test.describe('somebody blocked comes in after', () => {
  test('says so once, with a way out', async ({ page }) => {
    await mockShared(page, []);
    await page.goto(editorUrl('code'));
    await opened(page);
    const toast = page.locator('nc-toast-host nc-notice', { hasText: 'Moss is here too' });

    const moss = await comeIn(page, MOSS);
    await expect(toast).toContainText(
      'You blocked them. They see that you are here and what you work on.',
    );
    await toast.getByRole('button', { name: 'Dismiss' }).click();
    await moss.reload();
    await opened(moss);
    await expect(present(page)).toHaveCount(1);
    await expect(toast).toHaveCount(0);
    await page.reload();
    await opened(page);
    await expect(present(page)).toHaveCount(1);
    await expect(toast).toHaveCount(0);

    // Nothing of it reaches whoever is blocked.
    await expect(moss.locator('nc-toast-host nc-notice')).toHaveCount(0);

    await comeIn(page, VEX);
    const vex = page.locator('nc-toast-host nc-notice', { hasText: 'Vex is here too' });
    await vex.getByRole('button', { name: 'Leave' }).click();
    await expect(page).toHaveURL(/\/games$/);
  });

  test('says so of somebody blocked from another tab while both are inside', async ({ page }) => {
    const room = await mockShared(page, []);
    room.blocked = [];
    await page.goto(editorUrl('code'));
    await opened(page);
    await comeIn(page, MOSS);
    await expect(present(page)).toHaveCount(1);
    await expect(page.locator('nc-toast-host nc-notice')).toHaveCount(0);

    const tab = await anotherTab(page);
    await mockSignedIn(tab);
    await mockProfile(tab);
    await tab.route(`**/blocks/${MOSS.id}`, (route) => {
      room.blocked = [MOSS];
      return route.fulfill({ status: 204 });
    });
    await tab.goto('/u/moss');
    await tab.getByRole('button', { name: 'More about Moss' }).click();
    await tab.getByRole('button', { name: 'Block', exact: true }).click();
    await tab
      .getByRole('dialog', { name: 'Block Moss?' })
      .getByRole('button', { name: 'Block' })
      .click();
    await expect(page.locator('nc-toast-host nc-notice')).toContainText('Moss is here too');
  });

  test('says nothing of somebody the question already named', async ({ page }) => {
    await mockShared(page, [MOSS.id]);
    await page.goto(editorUrl('code'));
    await comeIn(page, MOSS);
    await question(page).getByRole('button', { name: 'Open anyway' }).click();
    await opened(page);
    await expect(present(page)).toHaveCount(1);
    await expect(page.locator('nc-toast-host nc-notice')).toHaveCount(0);
  });
});
