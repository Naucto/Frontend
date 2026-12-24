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
      this.signedIn && route.request().headers().authorization === `Bearer ${this.person.username}`
        ? take(route)
        : answer(401, { message: 'ended' })(route);

  async open(): Promise<this> {
    const { page, server, person } = this;
    await mockEditor(page);
    await page.route(
      '**/users/profile',
      this.guarded(answer(200, { ...person, nickname: person.username, role: 'User' })),
    );
    await page.route('**/auth/refresh', (route) =>
      this.signedIn
        ? answer(200, { access_token: person.username })(route)
        : answer(401, { message: 'ended' })(route),
    );
    // Asked for again and again while the socket is down, as when the server closed it.
    await page.route(
      '**/notifications/webrtc-offer',
      this.guarded(answer(200, { data: { signaling: ['ws://127.0.0.1:9'] } })),
    );
    await page.route('**/auth/login', (route) => {
      this.signedIn = true;
      return route.fulfill({ status: 201, json: { access_token: person.username } });
    });
    await page.route(
      `**/work-sessions/join/${PROJECT_ID}`,
      this.guarded((route) => {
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
    await page.goto(editorUrl('game'));
    await expect(this.summary()).toBeVisible();
    return this;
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

test('a guest saves for a host signed out from elsewhere, who still works with them', async ({
  page,
}) => {
  // Two editors load, and each step waits for a pause to be saved.
  test.slow();
  const { server, host, guest } = await together(page);
  await host.signOut();
  await expect.poll(() => server.hostId, SOON).toBe(LOUIS.id);
  await guest.description().fill('By the guest');
  await expect.poll(() => server.text('longDescription'), SOON).toBe('By the guest');

  // Out, the host stays in the room: what they write is heard, and stored by the other.
  await host.told().getByRole('button', { name: 'OK' }).click();
  await expect(host.description()).toHaveValue('By the guest');
  await host.summary().fill('By the host, signed out');
  await expect(guest.summary()).toHaveValue('By the host, signed out');
  await expect(guest.present(LENA)).toBeVisible();
  await expect.poll(() => server.text('shortDescription'), SOON).toBe('By the host, signed out');
  expect(server.saves.at(-1)).toBe(LOUIS.username);

  await expect(host.told()).toBeVisible();
  await host.signIn();
  await expect.poll(() => [...server.users].sort(), SOON).toEqual([LENA.id, LOUIS.id].sort());
  // Longer than an absent host is waited for: whoever took over keeps it, and saves alone.
  await page.waitForTimeout(6000);
  const before = server.saves.length;
  await host.summary().fill('Both again');
  await expect.poll(() => server.text('shortDescription'), SOON).toBe('Both again');
  await page.waitForTimeout(4000);
  expect(server.hostId).toBe(LOUIS.id);
  expect(new Set(server.saves.slice(before))).toEqual(new Set([LOUIS.username]));
});
