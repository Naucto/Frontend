import { TestBed } from '@angular/core/testing';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installMemoryStorage } from '../../testing/memory-storage';
import { readJson, STORAGE_KEYS } from '../storage/local-storage';
import { AuthStore } from './auth.store';

const answered = new Map<string, (bearer: string | null) => Response>();
let refreshes = 0;

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });

const realFetch = globalThis.fetch;

/** Answers whatever the routes table holds for the path, and 404s everything else. */
const stub = async (request: Request): Promise<Response> => {
  const route = answered.get(new URL(request.url).pathname);
  return route ? route(request.headers.get('Authorization')) : json(404, { message: 'no route' });
};

describe('AuthStore', () => {
  const store = (): InstanceType<typeof AuthStore> => TestBed.inject(AuthStore);

  beforeEach(() => {
    answered.clear();
    refreshes = 0;
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [{ provide: QueryClient, useValue: new QueryClient() }],
    });
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = stub as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('leaves no token behind when the profile cannot be read after a login', async () => {
    answered.set('/auth/login', () => json(201, { access_token: 'tok' }));
    answered.set('/users/profile', () => json(500, { message: 'boom' }));

    await expect(store().loginWithPassword('a@b.test', 'pw')).rejects.toThrow();

    expect(store().accessToken()).toBeNull();
    expect(store().status()).toBe('anonymous');
  });

  it.each([
    ['Admin', true],
    ['Moderator', true],
    ['User', false],
  ])('reads a signed-in %s as staff: %s', async (role, staff) => {
    answered.set('/auth/login', () => json(201, { access_token: 'tok' }));
    answered.set('/users/profile', () => json(200, { id: uuidOf(1), username: 'alice', role }));

    await store().loginWithPassword('a@b.test', 'pw');

    expect(store().role()).toBe(role);
    expect(store().isStaff()).toBe(staff);
  });

  it('carries the suspension the profile reports, and none in good standing', async () => {
    const suspension = { since: '2026-11-01T00:00:00.000Z', until: null };
    answered.set('/auth/login', () => json(201, { access_token: 'tok' }));
    answered.set('/users/profile', () =>
      json(200, { id: uuidOf(1), username: 'alice', suspension }),
    );

    await store().loginWithPassword('a@b.test', 'pw');
    expect(store().suspension()).toEqual(suspension);

    answered.set('/users/profile', () =>
      json(200, { id: uuidOf(1), username: 'alice', suspension: null }),
    );
    await store().refreshProfile();
    expect(store().suspension()).toBeNull();
  });

  it('spares the question for as long as the server said, and not past it', async () => {
    vi.useFakeTimers();
    try {
      answered.set('/auth/login', () => json(201, { access_token: 'tok', recent_for: 900 }));
      answered.set('/users/profile', () => json(200, { id: uuidOf(1), username: 'alice' }));
      answered.set('/auth/reauthenticate', () =>
        json(201, { access_token: 'proven', recent_for: 900 }),
      );

      await store().loginWithPassword('a@b.test', 'pw');
      expect(store().isRecent()).toBe(true);
      vi.advanceTimersByTime(900_000);
      expect(store().isRecent()).toBe(false);

      await store().reauthenticate({ password: 'pw' });
      expect(store().isRecent()).toBe(true);
      expect(store().accessToken()).toBe('proven');
    } finally {
      vi.useRealTimers();
    }
  });

  it('takes how long it stays recent from a renewal too', async () => {
    let recentFor = 0;
    answered.set('/auth/refresh', () =>
      json(201, { access_token: 'renewed', recent_for: recentFor }),
    );
    answered.set('/users/profile', () => json(200, { id: uuidOf(1), username: 'alice' }));
    await store().bootstrap();
    expect(store().isRecent()).toBe(false);

    recentFor = 900;
    await store().refresh();
    expect(store().isRecent()).toBe(true);
  });

  it('asks when the server does not say how long it stays recent', async () => {
    answered.set('/auth/login', () => json(201, { access_token: 'tok' }));
    answered.set('/users/profile', () => json(200, { id: uuidOf(1), username: 'alice' }));

    await store().loginWithPassword('a@b.test', 'pw');

    expect(store().isRecent()).toBe(false);
  });

  it('reads nobody as staff before anyone signs in', () => {
    expect(store().role()).toBeNull();
    expect(store().isStaff()).toBe(false);
  });

  it('drops the session when a refresh lands on the account the cookie now belongs to', async () => {
    answered.set('/auth/refresh', () => {
      refreshes += 1;
      return json(200, { access_token: `t${String(refreshes)}` });
    });
    answered.set('/users/profile', (bearer) =>
      bearer === 'Bearer t1'
        ? json(200, { id: uuidOf(1), username: 'alice', nickname: 'Alice' })
        : json(200, { id: uuidOf(2), username: 'bob', nickname: 'Bob' }),
    );

    await store().bootstrap();
    expect(store().displayName()).toBe('Alice');

    await expect(store().refresh()).resolves.toBeNull();

    expect(store().status()).toBe('anonymous');
    expect(store().sessionExpired()).toBe(true);
    expect(store().accessToken()).toBeNull();
  });

  const signIn = async (): Promise<void> => {
    answered.set('/auth/refresh', () => {
      refreshes += 1;
      return json(200, { access_token: `t${String(refreshes)}` });
    });
    answered.set('/users/profile', () => json(200, { id: uuidOf(1), username: 'alice' }));
    await store().bootstrap();
    expect(store().status()).toBe('authenticated');
  };

  it('expires the session when the server refuses the refresh cookie', async () => {
    await signIn();
    answered.set('/auth/refresh', () => json(401, { message: 'Refresh token expired' }));

    await expect(store().refresh()).resolves.toBeNull();

    expect(store().status()).toBe('anonymous');
    expect(store().sessionExpired()).toBe(true);
  });

  it('keeps the session through a refresh the network or the server failed to answer', async () => {
    await signIn();
    answered.set('/auth/refresh', () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(store().refresh()).resolves.toBeNull();
    expect(store().status()).toBe('authenticated');

    answered.set('/auth/refresh', () => json(502, { message: 'Bad Gateway' }));
    await expect(store().refresh()).resolves.toBeNull();
    expect(store().status()).toBe('authenticated');
    expect(store().sessionExpired()).toBe(false);
  });

  it('refreshes and signs out again when the access token had lapsed', async () => {
    await signIn();
    const logouts: (string | null)[] = [];
    answered.set('/auth/logout', (bearer) => {
      logouts.push(bearer);
      return bearer === 'Bearer t2' ? json(200, {}) : json(401, { message: 'Unauthorized' });
    });

    await store().logout();

    expect(logouts).toEqual([null, 'Bearer t2']);
    expect(store().status()).toBe('anonymous');
  });

  it('renews when another tab proved who this is, so that this one does not ask again', async () => {
    let recentFor = 0;
    answered.set('/auth/refresh', () =>
      json(201, { access_token: 'renewed', recent_for: recentFor }),
    );
    answered.set('/users/profile', () => json(200, { id: uuidOf(1), username: 'alice' }));
    await store().bootstrap();
    expect(store().isRecent()).toBe(false);

    recentFor = 900;
    const other = new BroadcastChannel('naucto-session');
    other.postMessage('renew');
    await vi.waitFor(() => {
      expect(store().isRecent()).toBe(true);
    });
    other.close();
  });

  it('renews nothing on their word while signed out', async () => {
    answered.set('/auth/refresh', () => {
      refreshes += 1;
      return json(401, { message: 'no session' });
    });
    await store().bootstrap();
    expect(store().status()).toBe('anonymous');
    const before = refreshes;

    const other = new BroadcastChannel('naucto-session');
    other.postMessage('renew');
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(refreshes).toBe(before);
    other.close();
  });

  it('tells the other tabs once it proved who this is, and not of a mere renewal', async () => {
    const told = vi.fn();
    const other = new BroadcastChannel('naucto-session');
    other.addEventListener('message', told);
    await signIn();
    await store().refresh();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(told).not.toHaveBeenCalled();

    answered.set('/auth/reauthenticate', () => json(201, { access_token: 't', recent_for: 900 }));
    await store().reauthenticate({ password: 'pw' });
    await vi.waitFor(() => {
      expect(told).toHaveBeenCalledOnce();
    });
    other.close();
  });

  it('keeps renewals waiting while it proves who this is', async () => {
    await signIn();
    const request = vi.fn((_name: string, _options: LockOptions, run: () => unknown) => run());
    vi.stubGlobal('navigator', { locks: { request } });
    answered.set('/auth/reauthenticate', () => json(201, { access_token: 't', recent_for: 900 }));

    await store().reauthenticate({ password: 'pw' });

    expect(request).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
  });

  it('notes a session however it was opened', async () => {
    answered.set('/users/profile', () => json(200, { id: uuidOf(1), username: 'alice' }));
    answered.set('/auth/reauthenticate', () => json(201, { access_token: 't', recent_for: 900 }));
    answered.set('/auth/pending-link', () => json(201, { access_token: 't', recent_for: 900 }));
    const session = { access_token: 't', recent_for: 900 };
    for (const open of [
      () => store().completeOAuth(session),
      () => store().reauthenticate({ password: 'pw' }),
      () => store().completePendingLink('waiting', { password: 'pw' }),
      // What a change of password answers.
      () => {
        store().takeSession(session);
        return Promise.resolve();
      },
    ]) {
      installMemoryStorage();
      await open();
      expect(readJson(STORAGE_KEYS.hasSession, false)).toBe(true);
    }
  });

  it('leaves no trace of a session once signed out', async () => {
    installMemoryStorage();
    await signIn();
    expect(readJson(STORAGE_KEYS.hasSession, false)).toBe(true);
    answered.set('/auth/logout', () => json(200, {}));

    await store().logout();

    expect(readJson(STORAGE_KEYS.hasSession, false)).toBe(false);
  });

  it("drops the previous account's cached server state when the session ends", async () => {
    await signIn();
    const queries = TestBed.inject(QueryClient);
    queries.setQueryData(['projects', 'mine'], [{ id: uuidOf(7) }]);
    answered.set('/auth/logout', () => json(200, {}));

    await store().logout();

    expect(queries.getQueryData(['projects', 'mine'])).toBeUndefined();
  });
});
