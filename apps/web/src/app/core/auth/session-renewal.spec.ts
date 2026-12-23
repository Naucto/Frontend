import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { client } from '@naucto/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renewSession } from './session-renewal';

const realFetch = globalThis.fetch;

/** The browser's one cookie and the server behind it: a token works once, then its successor does. */
let cookie: string | null;
let current: string | null;
let asked: number;

const server = async (sent = cookie): Promise<Response> => {
  asked += 1;
  // Two requests under way have both left with the cookie of the moment.
  await new Promise((resolve) => setTimeout(resolve, 20));
  if (sent === null || sent !== current) {
    return new Response('{}', { status: 401, headers: { 'content-type': 'application/json' } });
  }
  current = `${sent}+`;
  cookie = current;
  return new Response(JSON.stringify({ access_token: current }), {
    status: 201,
    headers: { 'content-type': 'application/json' },
  });
};

/** The browser's one lock: a queue whose head may be waited for so long, or taken from its holder. */
const locks = (): Pick<LockManager, 'request'> => {
  let holder: { reject: (reason: unknown) => void } | null = null;
  const queue: (() => void)[] = [];
  const hold = (
    run: () => Promise<unknown>,
    resolve: (value: unknown) => void,
    reject: (reason: unknown) => void,
  ): void => {
    const mine = { reject };
    holder = mine;
    void run()
      .then(resolve, reject)
      .finally(() => {
        if (holder === mine) {
          holder = null;
          queue.shift()?.();
        }
      });
  };
  const request = (
    _name: string,
    { signal, steal }: LockOptions,
    run: () => Promise<unknown>,
  ): Promise<unknown> =>
    new Promise((resolve, reject) => {
      if (steal) {
        holder?.reject(new DOMException('taken', 'AbortError'));
        hold(run, resolve, reject);
        return;
      }
      const start = (): void => {
        hold(run, resolve, reject);
      };
      if (!holder) {
        start();
        return;
      }
      queue.push(start);
      signal?.addEventListener('abort', () => {
        const place = queue.indexOf(start);
        if (place >= 0) {
          queue.splice(place, 1);
          reject(signal.reason as Error);
        }
      });
    });
  return { request: request as LockManager['request'] };
};

const withLocks = (value: unknown): void => {
  vi.stubGlobal('navigator', value === undefined ? {} : { locks: value });
};

const statuses = async (tabs: number): Promise<(number | undefined)[]> =>
  (await Promise.all(Array.from({ length: tabs }, renewSession))).map(
    (answer) => answer.response?.status,
  );

describe('renewSession', () => {
  beforeEach(() => {
    cookie = 'a';
    current = 'a';
    asked = 0;
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = () => server();
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('renews two tabs in turn, the second with the cookie the first was given', async () => {
    withLocks(locks());

    expect(await statuses(2)).toEqual([201, 201]);
    expect(asked).toBe(2);
    expect(cookie).toBe('a++');
  });

  it('asks once more where there is no lock, and both tabs stay in', async () => {
    withLocks(undefined);

    expect(await statuses(2)).toEqual([201, 201]);
    expect(asked).toBe(3);
  });

  it.each([
    ['with a lock', true, 1],
    ['without one', false, 2],
  ])('takes a session that ended for one, %s', async (_name, lock, requests) => {
    withLocks(lock ? locks() : undefined);
    current = null;

    expect(await statuses(1)).toEqual([401]);
    expect(asked).toBe(requests);
  });

  /** The first tab's request takes `held` ms to reach a server the second tab stops waiting for. */
  const overtake = async (held: number): Promise<(number | undefined)[]> => {
    withLocks(locks());
    const patience = new AbortController();
    vi.spyOn(AbortSignal, 'timeout')
      .mockReturnValueOnce(new AbortController().signal)
      .mockReturnValueOnce(patience.signal)
      .mockReturnValue(new AbortController().signal);
    let first = true;
    globalThis.fetch = async () => {
      const sent = cookie;
      if (first) {
        first = false;
        await new Promise((resolve) => setTimeout(resolve, held));
      }
      return server(sent);
    };
    setTimeout(() => {
      patience.abort(new DOMException('waited too long', 'TimeoutError'));
    }, 50);
    return statuses(2);
  };

  it('keeps both tabs in when the one that holds the turn is overtaken, and loses', async () => {
    expect(await overtake(200)).toEqual([201, 201]);
  });

  it('keeps both tabs in when the one that holds the turn is overtaken, and wins', async () => {
    expect(await overtake(45)).toEqual([201, 201]);
  });

  it('asks nothing more of a network that does not answer', async () => {
    withLocks(locks());
    const fetchFails = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    globalThis.fetch = fetchFails;

    await renewSession().catch(() => undefined);
    expect(fetchFails).toHaveBeenCalledOnce();
  });
});

/** The rule only holds while every renewal takes its turn, the one of a sign-out included. */
it('leaves the refresh route to renewSession', () => {
  const app = join(import.meta.dirname, '../..');
  const callers = readdirSync(app, { recursive: true, encoding: 'utf8' }).filter(
    (path) =>
      path.endsWith('.ts') &&
      !path.endsWith('.spec.ts') &&
      readFileSync(join(app, path), 'utf8').includes('authControllerRefresh'),
  );

  expect(callers).toEqual([join('core', 'auth', 'session-renewal.ts')]);
});
