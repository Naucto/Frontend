import type { BrowserContext, Page, Request } from '@playwright/test';

import { uuidOf } from '../packages/api-client/testing';
import { boxOf } from './editor/helpers';
import { expect, test } from './fixtures';
import { PLAY, release, serveGame } from './mocks/game';
import { answer, mockSignedIn } from './mocks/session';

interface Sent {
  path: string;
  body: Record<string, unknown>;
  authorization: string | undefined;
}

type Replies = Partial<Record<string, (body: Record<string, unknown>) => unknown>>;

const PROCEED = { rotateVisitor: false, rotateSession: false, disabled: false };
const INGEST = /\/(analytics\/(events|play|beat|ping|link)|projects\/releases\/[^/]+\/view)$/;

const SUMMARY = {
  tracked: true,
  linkedBrowsers: 1,
  lifetime: { plays: 2, playtimeMs: 600_000 },
  thisMonth: { plays: 1, playtimeMs: 300_000 },
  gamesPlayed: 1,
  topGames: [],
  lastActiveAt: null,
  lastActiveIsExact: true,
};

const defaultReply = (path: string): unknown => {
  if (path.endsWith('/events')) {
    return { ...PROCEED, accepted: [], rejected: [] };
  }
  if (path.endsWith('/play')) {
    return { ...PROCEED, status: 'ok' };
  }
  if (path.endsWith('/beat')) {
    return PROCEED;
  }
  if (path.endsWith('/link')) {
    return { status: 'linked' };
  }
  return null;
};

/** Records every usage report the page sends, and answers it as the server would. */
async function collect(page: Page, replies: Replies = {}): Promise<Sent[]> {
  const sent: Sent[] = [];
  await page.route(INGEST, (route) => {
    const request: Request = route.request();
    const path = new URL(request.url()).pathname;
    const body = JSON.parse(request.postData() ?? '{}') as Record<string, unknown>;
    sent.push({ path, body, authorization: request.headers().authorization });
    const reply = replies[path]?.(body) ?? defaultReply(path);
    return reply === null
      ? route.fulfill({ status: 204 })
      : route.fulfill({ json: reply as Record<string, unknown> });
  });
  return sent;
}

async function analyticsOn(page: Page, on = true): Promise<void> {
  await page.route('**/features', answer(200, { monetization: false, analytics: on }));
}

async function consent(context: BrowserContext, analytics: boolean): Promise<void> {
  const value = encodeURIComponent(JSON.stringify({ v: 1, analytics, at: Date.now() }));
  await context.addCookies([{ name: 'naucto_consent', value, url: 'http://localhost:3001' }]);
}

async function cookie(context: BrowserContext, name: string): Promise<string | undefined> {
  return (await context.cookies()).find((entry) => entry.name === name)?.value;
}

/** Waits for the page the app routed to, then sends what is queued as it would on its way out. */
async function flush(page: Page): Promise<void> {
  await expect(page.getByRole('link', { name: 'Privacy' }).first()).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
}

const paths = (sent: Sent[], path: string): Sent[] => sent.filter((entry) => entry.path === path);

/** The visitor a page view of `route` was reported under. */
const visitorOf = (sent: Sent[], route: string): unknown =>
  paths(sent, '/analytics/events').find(({ body }) =>
    (body.events as { route: string }[]).some((event) => event.route === route),
  )?.body.visitorId;

test.describe('consent and usage analytics', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/auth/refresh', answer(401, {}));
  });

  test('refusing stores the choice and nothing else', async ({ page, context }) => {
    await analyticsOn(page);
    await collect(page);
    await page.goto('/hub');

    const banner = page.getByRole('region', { name: 'Usage analytics' });
    await banner.getByRole('button', { name: 'Refuse' }).click();

    await expect(banner).toBeHidden();
    expect((await context.cookies()).map(({ name }) => name)).toEqual(['naucto_consent']);
  });

  test('before any choice, the tab only sends pings without an identifier', async ({
    page,
    context,
  }) => {
    await analyticsOn(page);
    const sent = await collect(page);
    await page.goto('/hub');

    await expect.poll(() => paths(sent, '/analytics/ping').length).toBeGreaterThan(0);
    await flush(page);
    for (const { path, body, authorization } of sent) {
      expect(path).toBe('/analytics/ping');
      expect(body).not.toHaveProperty('visitorId');
      expect(body).not.toHaveProperty('sessionId');
      expect(authorization).toBeUndefined();
    }
    expect(await context.cookies()).toEqual([]);
  });

  test('after accepting, each new page is one view under one visitor', async ({
    page,
    context,
  }) => {
    await analyticsOn(page);
    const sent = await collect(page);
    await page.goto('/hub');
    const banner = page.getByRole('region', { name: 'Usage analytics' });
    await banner.getByRole('button', { name: 'Accept' }).click();
    // The banner goes in the pass that queues this page's view: a flush before it sends nothing.
    await expect(banner).toBeHidden();
    await flush(page);
    await page.goto(`/play/${uuidOf(1)}`);
    await flush(page);
    await page.goto(`/play/${uuidOf(2)}`);
    await flush(page);

    await expect
      .poll(() =>
        paths(sent, '/analytics/events')
          .flatMap(({ body }) => body.events as { route: string }[])
          .map(({ route }) => route),
      )
      .toEqual(['hub', 'play/:id', 'play/:id']);
    const visitor = await cookie(context, 'naucto_vid');
    for (const { body, authorization } of paths(sent, '/analytics/events')) {
      expect(body.visitorId).toBe(visitor);
      expect(authorization).toBeUndefined();
    }
  });

  test('pressing Play reports the start at once, counts a view, and reports the end', async ({
    page,
    context,
  }) => {
    await serveGame(page, 'function _update() end');
    await analyticsOn(page);
    await consent(context, true);
    const sent = await collect(page);
    await page.goto(PLAY);

    await page.getByRole('button', { name: 'Play' }).first().click();
    await expect.poll(() => paths(sent, '/analytics/play').length).toBe(1);
    const visitor = await cookie(context, 'naucto_vid');
    expect(paths(sent, '/analytics/play')[0]?.body).toMatchObject({
      visitorId: visitor,
      phase: 'START',
      play: { releaseId: release.id, continued: false },
    });
    await expect
      .poll(() => paths(sent, `/projects/releases/${release.id}/view`).map(({ body }) => body))
      .toEqual([{ visitorId: visitor }]);

    await flush(page);
    await expect
      .poll(() => paths(sent, '/analytics/play').map(({ body }) => [body.phase, body.endReason]))
      .toEqual([
        ['START', undefined],
        ['END', 'pagehide'],
      ]);
  });

  test('erasing in one tab gives every tab a fresh visitor', async ({ page, context }) => {
    await mockSignedIn(page);
    await analyticsOn(page);
    await consent(context, true);
    await page.route('**/users/me/analytics', (route) =>
      route.request().method() === 'DELETE'
        ? route.fulfill({ json: { erasedBrowsers: 1 } })
        : route.fulfill({ json: SUMMARY }),
    );
    const sent = await collect(page);
    const other = await context.newPage();
    await mockSignedIn(other);
    await analyticsOn(other);
    const otherSent = await collect(other);
    await other.goto('/hub');
    await page.goto('/settings/privacy');
    await expect.poll(() => paths(sent, '/analytics/link').length).toBeGreaterThan(0);
    const before = await cookie(context, 'naucto_vid');

    await page.getByRole('button', { name: 'Erase' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Erase' }).click();

    await expect.poll(() => cookie(context, 'naucto_vid')).not.toBe(before);
    const after = await cookie(context, 'naucto_vid');
    await expect
      .poll(() => paths(sent, '/analytics/link').at(-1)?.body)
      .toEqual({ visitorId: after });

    await other.getByRole('link', { name: 'Privacy' }).first().click();
    await expect(other.getByRole('heading', { name: 'Privacy' })).toBeVisible();
    await flush(other);
    await expect.poll(() => visitorOf(otherSent, 'privacy')).toBe(after);
  });

  test('a visitor the server refuses is replaced once, whatever answers come late', async ({
    page,
    context,
  }) => {
    await analyticsOn(page);
    await consent(context, true);
    let refused: unknown;
    const refuse = (body: Record<string, unknown>): unknown =>
      body.visitorId === refused ? { ...PROCEED, rotateVisitor: true } : undefined;
    const sent = await collect(page, {
      '/analytics/beat': refuse,
      '/analytics/events': (body) => {
        const verdict = refuse(body);
        return verdict ? { ...verdict, accepted: [], rejected: [] } : undefined;
      },
    });
    await page.route('**/analytics/beat', async (route) => {
      refused ??= (JSON.parse(route.request().postData() ?? '{}') as { visitorId: string })
        .visitorId;
      await route.fallback();
    });
    await page.goto('/hub');
    await expect.poll(() => paths(sent, '/analytics/beat').length).toBe(1);
    await expect.poll(() => cookie(context, 'naucto_vid')).not.toBe(refused);
    const replacement = await cookie(context, 'naucto_vid');

    await flush(page);
    await expect.poll(() => paths(sent, '/analytics/events').length).toBe(1);
    expect(await cookie(context, 'naucto_vid')).toBe(replacement);

    await page.getByRole('link', { name: 'Privacy' }).first().click();
    await expect(page.getByRole('heading', { name: 'Privacy' })).toBeVisible();
    await flush(page);
    await expect.poll(() => visitorOf(sent, 'privacy')).toBe(replacement);
  });

  test('a tab signed in as another account than the browser stops and refreshes', async ({
    page,
    context,
  }) => {
    await mockSignedIn(page, { id: uuidOf(1) });
    await analyticsOn(page);
    await consent(context, true);
    const sent = await collect(page);
    await page.goto('/hub');
    await expect.poll(() => paths(sent, '/analytics/link').length).toBe(1);
    const visitor = await cookie(context, 'naucto_vid');
    await expect(page.getByRole('link', { name: 'Privacy' }).first()).toBeVisible();

    await page.unroute('**/auth/refresh');
    const refreshed = page.waitForRequest('**/auth/refresh');
    await page.route('**/auth/refresh', answer(401, {}));
    await page.evaluate((userId) => {
      new BroadcastChannel('naucto-analytics').postMessage({ type: 'account-changed', userId });
    }, uuidOf(2));

    await refreshed;
    await expect(page.getByRole('dialog')).toContainText('You have been signed out');
    expect(await cookie(context, 'naucto_vid')).toBe(visitor);
    expect(paths(sent, '/analytics/link')).toHaveLength(1);
  });

  test('the OAuth popup shows no banner and sends nothing', async ({ page }) => {
    await analyticsOn(page);
    const sent = await collect(page);
    await page.goto('/oauth/callback?code=abc&state=xyz');

    await page.waitForTimeout(1_500);
    await expect(page.getByRole('region', { name: 'Usage analytics' })).toHaveCount(0);
    expect(sent).toEqual([]);
  });

  test('with analytics off there is no banner and nothing is sent, but history stays visible', async ({
    page,
  }) => {
    await mockSignedIn(page);
    await analyticsOn(page, false);
    await page.route('**/users/me/analytics', answer(200, SUMMARY));
    const sent = await collect(page);
    await page.goto('/settings/privacy');

    await expect(page.getByText('Linked browsers')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Download' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'Usage analytics' })).toHaveCount(0);
    await flush(page);
    await page.waitForTimeout(500);
    expect(sent).toEqual([]);
  });
});

test.describe('Settings › Privacy, the games played longest', () => {
  const HOUR = 3_600_000;
  interface TopGame {
    releaseId: string;
    name: string | null;
    creator: { id: string; username: string } | null;
    coverUrl: string | null;
    disk: { color: string; finish: string } | null;
    plays: number;
    playtimeMs: number;
  }
  const game = (
    index: number,
    name: string,
    username: string,
    plays: number,
    playtimeMs: number,
  ): TopGame => ({
    releaseId: uuidOf(100 + index),
    name,
    creator: { id: uuidOf(200 + index), username },
    coverUrl: `https://cdn.e2e/covers/${String(index)}.png`,
    disk: index === 1 ? { color: '#ff8426', finish: 'stripes' } : null,
    plays,
    playtimeMs,
  });
  const DELETED: TopGame = {
    releaseId: uuidOf(150),
    name: null,
    creator: null,
    coverUrl: null,
    disk: null,
    plays: 22,
    playtimeMs: 5 * HOUR + 12 * 60_000,
  };
  const LONG = 'The Legend of the Very Long Title That Never Seems to End: Director’s Cut';
  const TOP = [
    game(1, 'NEON RUSH', 'vincent', 41, 12 * HOUR + 25 * 60_000),
    DELETED,
    game(3, LONG, 'louis', 19, 3 * HOUR),
    game(4, 'Puyo Tsu', 'guillaume', 12, HOUR + 50 * 60_000),
    game(5, 'HYPERGRID', 'alexis', 6, 38 * 60_000),
  ];

  async function open(page: Page, topGames: TopGame[]): Promise<void> {
    await mockSignedIn(page);
    await analyticsOn(page, false);
    await page.route('**/covers/*.png', (route) =>
      route.fulfill({ path: 'e2e/mocks/banner.png', contentType: 'image/png' }),
    );
    await page.route('**/users/me/analytics', answer(200, { ...SUMMARY, topGames }));
    await page.goto('/settings/privacy');
  }

  test('each is a disk with its name, its creator, the time played and the plays', async ({
    page,
  }) => {
    await open(page, TOP);
    const group = page.locator('nc-settings-group', { hasText: 'Played longest' });
    const games = group.getByRole('listitem');
    await expect(games).toHaveCount(5);

    const neon = games.nth(0);
    await expect(neon.getByRole('link')).toHaveAttribute('href', `/play/${uuidOf(101)}`);
    await expect(neon.locator('nc-disk-name')).toHaveText('NEON RUSH');
    await expect(neon).toContainText('vincent');
    await expect(neon).toContainText('12 h 25 min');
    await expect(neon).toContainText('41');
    await expect(neon.locator('img').first()).toHaveAttribute(
      'src',
      'https://cdn.e2e/covers/1.png',
    );

    // A deleted game keeps its counts, and has no link, no cover and no creator.
    const deleted = games.nth(1);
    await expect(deleted.locator('nc-disk-name')).toHaveText('A deleted game');
    await expect(deleted.getByRole('link')).toHaveCount(0);
    await expect(deleted.locator('nc-user-avatar')).toHaveCount(0);
    await expect(deleted).toContainText('5 h 12 min');

    // A long name stays on one line under its disk, as short ones do.
    const height = async (index: number): Promise<number> =>
      (await boxOf(games.nth(index).locator('nc-disk-name'))).height;
    expect(await height(2)).toBe(await height(0));
  });

  test('one game is one disk', async ({ page }) => {
    await open(page, TOP.slice(0, 1));
    const group = page.locator('nc-settings-group', { hasText: 'Played longest' });
    await expect(group.getByRole('listitem')).toHaveCount(1);
  });

  test('says so when no game was played', async ({ page }) => {
    await open(page, []);
    const group = page.locator('nc-settings-group', { hasText: 'Played longest' });
    await expect(group.getByText('No game played yet.')).toBeVisible();
    await expect(group.getByRole('listitem')).toHaveCount(0);
  });
});
