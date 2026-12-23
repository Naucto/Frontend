import { client } from '@naucto/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { renewSession } from './session-renewal';

const realFetch = globalThis.fetch;

/** The browser's one cookie and the server behind it: a token works once, then its successor does. */
let cookie: string | null;
let current: string | null;
let asked: number;

const server = async (): Promise<Response> => {
  asked += 1;
  const sent = cookie;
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

/** One lock for the whole browser, held until what runs under it settles. */
const locks = (): Pick<LockManager, 'request'> => {
  let last: Promise<unknown> = Promise.resolve();
  return {
    request: ((_name: string, _options: LockOptions, run: () => Promise<unknown>) => {
      const turn = last.then(run);
      last = turn.catch(() => undefined);
      return turn;
    }) as LockManager['request'],
  };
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
    globalThis.fetch = server;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllGlobals();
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

  it('goes ahead when its turn does not come', async () => {
    withLocks({
      request: () => Promise.reject(new DOMException('waited too long', 'TimeoutError')),
    });

    expect(await statuses(1)).toEqual([201]);
  });

  it('asks nothing more of a network that does not answer', async () => {
    withLocks(locks());
    const fetchFails = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    globalThis.fetch = fetchFails;

    await renewSession().catch(() => undefined);
    expect(fetchFails).toHaveBeenCalledOnce();
  });
});
