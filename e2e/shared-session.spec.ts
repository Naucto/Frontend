import type { Locator, Page, Route } from '@playwright/test';
import * as Y from 'yjs';

import { uuidOf } from '../packages/api-client/testing';
import { editorUrl, mockEditor, PROJECT_ID, projectRoute } from './editor-mocks';
import { expect, test } from './fixtures';
import { answer } from './mocks/session';

/** The two who work on the mocked project. */
const LENA = { id: uuidOf(1), username: 'alexis' };
const LOUIS = { id: uuidOf(4), username: 'priax' };
type Person = typeof LENA;

/** Longer than an edit waits to be saved, or an absent host to be given up on. */
const SOON = { timeout: 15_000 };

/** The work session and the saved game as the server holds them, for everyone who opens the project. */
class Server {
  users: string[] = [];
  hostId = LENA.id;
  content = Buffer.alloc(0);
  /** Who wrote the game, in order. */
  readonly saves: string[] = [];

  takeOut(userId: string): void {
    this.users = this.users.filter((user) => user !== userId);
    if (this.hostId === userId) {
      this.hostId = [...this.users].sort()[0] ?? this.hostId;
    }
  }

  join(userId: string): void {
    this.users = [...new Set([...this.users, userId])];
    if (!this.users.includes(this.hostId)) {
      this.hostId = userId;
    }
  }

  /** A text of the saved game. */
  text(key: 'longDescription' | 'shortDescription'): string {
    const doc = new Y.Doc();
    if (this.content.length) {
      Y.applyUpdate(doc, this.content);
    }
    return doc.getText(key).toString();
  }
}

/** Somebody's editor on the project. Pages of one browser reach each other with no network. */
class Editor {
  signedIn = true;
  /** Which of its access tokens the server still takes. */
  private turn = 0;
  /** How many times it asked for its place. */
  joins = 0;

  constructor(
    readonly page: Page,
    private readonly server: Server,
    private readonly person: Person,
  ) {}

  readonly summary = (): Locator =>
    this.page.getByRole('textbox', { name: 'Summary', includeHidden: true });
  readonly description = (): Locator =>
    this.page.getByRole('textbox', { name: 'Description', exact: true, includeHidden: true });
  readonly told = (): Locator =>
    this.page.getByRole('dialog').filter({ hasText: 'You have been signed out' });
  /** The names under "In session". */
  readonly present = (who: Person): Locator =>
    this.page
      .getByRole('list', { name: 'In session', includeHidden: true })
      .getByText(who.username, { exact: true });

  private readonly guarded =
    (take: (route: Route) => Promise<void>) =>
    (route: Route): Promise<void> =>
      this.signedIn && route.request().headers().authorization === `Bearer ${this.token()}`
        ? take(route)
        : answer(401, { message: 'ended' })(route);

  private readonly token = (): string => `${this.person.username} ${String(this.turn)}`;

  async open(): Promise<this> {
    const { page, server, person } = this;
    await mockEditor(page);
    await page.route(
      '**/users/profile',
      this.guarded(answer(200, { ...person, nickname: person.username, role: 'User' })),
    );
    await page.route('**/auth/refresh', (route) =>
      this.signedIn
        ? answer(200, { access_token: this.token() })(route)
        : answer(401, { message: 'ended' })(route),
    );
    // Asked for again and again while the socket is down, as when the server closed it.
    await page.route(
      '**/notifications/webrtc-offer',
      this.guarded(answer(200, { data: { signaling: ['ws://127.0.0.1:9'] } })),
    );
    await page.route('**/auth/login', (route) => {
      this.signedIn = true;
      return route.fulfill({ status: 201, json: { access_token: this.token() } });
    });
    await page.route(
      `**/work-sessions/join/${PROJECT_ID}`,
      this.guarded((route) => {
        this.joins += 1;
        server.join(person.id);
        return answer(201, {
          roomId: `shared-${PROJECT_ID}`,
          hostId: server.hostId,
          webrtcOffer: {
            signaling: ['ws://127.0.0.1:9'],
            maxConns: 10,
            peerOpts: { config: { iceServers: [] } },
          },
        })(route);
      }),
    );
    await page.route(
      `**/work-sessions/info/${PROJECT_ID}`,
      this.guarded((route) =>
        answer(200, { hostId: server.hostId, users: server.users, project: PROJECT_ID })(route),
      ),
    );
    await page.route(
      `**/work-sessions/kick/${PROJECT_ID}`,
      this.guarded((route) => {
        server.takeOut((route.request().postDataJSON() as { userId: string }).userId);
        return answer(200, {})(route);
      }),
    );
    await page.route(
      `**/work-sessions/leave/${PROJECT_ID}`,
      this.guarded((route) => {
        server.takeOut(person.id);
        return route.fulfill({ status: 204 });
      }),
    );
    await page.route(
      projectRoute('content'),
      this.guarded((route) => {
        if (route.request().method() === 'GET') {
          return route.fulfill({ body: server.content, contentType: 'application/octet-stream' });
        }
        const sent = route.request().postDataBuffer() ?? Buffer.alloc(0);
        const start = sent.indexOf('\r\n\r\n') + 4;
        server.content = sent.subarray(start, sent.lastIndexOf('\r\n--'));
        server.saves.push(person.username);
        return answer(200, { id: PROJECT_ID })(route);
      }),
    );
    await page.route(
      projectRoute('versions'),
      this.guarded((route) =>
        answer(200, { versions: [{ name: '1', date: `save ${String(server.saves.length)}` }] })(
          route,
        ),
      ),
    );
    await page.goto(editorUrl('game'));
    await expect(this.summary()).toBeVisible();
    return this;
  }

  /** Its access token runs out, which a renewal makes up for. */
  lapse(): void {
    this.turn += 1;
  }

  /** Its session is ended from another device; the page finds out at its next request. */
  async signOut(): Promise<void> {
    this.signedIn = false;
    await expect(this.told()).toBeVisible({ timeout: 15_000 });
  }

  /** From the question, over the editor. */
  async signIn(): Promise<void> {
    await this.told().getByRole('button', { name: 'Sign in' }).click();
    const form = this.page.getByRole('dialog').filter({ hasText: 'This needs an account' });
    await form.getByLabel('Email').fill('someone@naucto.test');
    await form.getByLabel('Password').fill('hunter2hunter');
    await form.getByRole('button', { name: 'Sign in' }).click();
    await expect(form).toHaveCount(0);
  }
}

/** Two editors load, and each step waits for a pause to be saved: near the usual limit on a busy machine. */
test.slow();

async function together(page: Page): Promise<{ server: Server; host: Editor; guest: Editor }> {
  const server = new Server();
  const host = await new Editor(page, server, LENA).open();
  const guest = await new Editor(await page.context().newPage(), server, LOUIS).open();
  await host.summary().fill('Together');
  await expect(guest.summary()).toHaveValue('Together');
  await expect(guest.present(LENA)).toBeVisible();
  await expect.poll(() => server.text('shortDescription'), SOON).toBe('Together');
  return { server, host, guest };
}

test('a host signed out from elsewhere leaves the session, and the guest saves in its place', async ({
  page,
}) => {
  const { server, host, guest } = await together(page);
  await host.signOut();
  await host.told().getByRole('button', { name: 'OK' }).click();
  await expect(guest.present(LENA)).toHaveCount(0);
  await expect(host.present(LOUIS)).toHaveCount(0);
  await expect(host.present(LENA)).toBeVisible();

  await guest.description().fill('An hour of work');
  await expect.poll(() => server.text('longDescription'), SOON).toBe('An hour of work');
  expect(server.saves.at(-1)).toBe(LOUIS.username);
  expect(server.hostId).toBe(LOUIS.id);
  // Nothing came in, and nothing goes out.
  await expect(host.description()).not.toHaveValue('An hour of work');
  await host.summary().fill('Written while out');
  await expect(host.told()).toBeVisible();
  await expect(guest.summary()).toHaveValue('Together');
  expect(server.text('shortDescription')).toBe('Together');
});

test('who comes back finds what the others did and left, under their own work', async ({
  page,
}) => {
  const { server, host, guest } = await together(page);
  await host.summary().fill('Together, and more');
  await host.signOut();
  await expect(guest.present(LENA)).toHaveCount(0);
  await guest.description().fill('An hour of work');
  await expect.poll(() => server.text('longDescription'), SOON).toBe('An hour of work');
  await guest.page.close();
  // What a page says as it goes away reaches a server, and no route of a test.
  server.takeOut(LOUIS.id);
  await host.told().getByRole('button', { name: 'OK' }).click();
  await host.summary().fill('Written while out');
  await expect(host.told()).toBeVisible();
  const before = server.saves.length;

  await host.signIn();
  await expect(host.description()).toHaveValue('An hour of work');
  await expect(host.summary()).toHaveValue('Written while out');
  await expect.poll(() => server.text('shortDescription'), SOON).toBe('Written while out');
  expect(server.saves.slice(before)).toEqual([LENA.username]);
  expect(server.text('longDescription')).toBe('An hour of work');
});

test('who comes back while the others are there works with them again', async ({ page }) => {
  const { server, host, guest } = await together(page);
  await host.signOut();
  await expect(guest.present(LENA)).toHaveCount(0);
  await guest.description().fill('An hour of work');
  await expect.poll(() => server.text('longDescription'), SOON).toBe('An hour of work');
  await host.told().getByRole('button', { name: 'OK' }).click();
  await host.summary().fill('Written while out');

  await host.signIn();
  await expect(guest.summary()).toHaveValue('Written while out');
  await expect(host.description()).toHaveValue('An hour of work');
  await expect(guest.present(LENA)).toBeVisible();
  await expect(host.present(LOUIS)).toBeVisible();
  await expect.poll(() => server.text('shortDescription'), SOON).toBe('Written while out');
  // Longer than an absent host is waited for: whoever took over keeps it.
  await page.waitForTimeout(6000);
  expect(server.hostId).toBe(LOUIS.id);
  expect([...server.users].sort()).toEqual([LENA.id, LOUIS.id].sort());
  await host.summary().fill('Both again');
  await expect.poll(() => server.text('shortDescription'), SOON).toBe('Both again');
  expect(server.saves.at(-1)).toBe(LOUIS.username);
});

test('a guest signed out from elsewhere leaves alone, and comes back with their work', async ({
  page,
}) => {
  const { server, host, guest } = await together(page);
  await guest.signOut();
  await expect(host.present(LOUIS)).toHaveCount(0);
  await guest.told().getByRole('button', { name: 'OK' }).click();
  await guest.description().fill('Written while out');
  await expect(guest.told()).toBeVisible();
  await host.summary().fill('The host goes on');
  await expect.poll(() => server.text('shortDescription'), SOON).toBe('The host goes on');
  await expect(guest.summary()).toHaveValue('Together');
  expect(server.hostId).toBe(LENA.id);

  await guest.signIn();
  await expect(guest.summary()).toHaveValue('The host goes on');
  await expect(host.description()).toHaveValue('Written while out');
  await expect.poll(() => server.text('longDescription'), SOON).toBe('Written while out');
  expect(new Set(server.saves)).toEqual(new Set([LENA.username]));
});

test('a session that lapses and renews by itself takes nobody out', async ({ page }) => {
  const { server, host, guest } = await together(page);
  const joins = host.joins;
  host.lapse();
  await host.summary().fill('Still here');

  await expect.poll(() => server.text('shortDescription'), SOON).toBe('Still here');
  await guest.description().fill('So am I');
  await expect(host.description()).toHaveValue('So am I');
  await expect(guest.present(LENA)).toBeVisible();
  await expect(host.told()).toHaveCount(0);
  expect(host.joins).toBe(joins);
  expect(server.hostId).toBe(LENA.id);
});
