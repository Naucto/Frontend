import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import { client } from '@naucto/api-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installMemoryStorage } from '../../testing/memory-storage';
import { noteSession, renewSession, replaceSession } from './session-renewal';

const realFetch = globalThis.fetch;

/** The browser's one cookie and the server behind it: a token works once, then its successor does. */
let cookie: string;
let current: string | null;
let asked: number;
/** How long each request takes to reach the server, in the order they leave; the last one for good. */
let delays: number[];
/** The same for the way back, which the new cookie travels with. */
let returns: number[];

const never = Infinity;

const server = async (dropped: AbortSignal): Promise<Response> => {
  const sent = cookie;
  const delay = delays[Math.min(asked, delays.length - 1)] ?? 0;
  const back = returns[Math.min(asked, returns.length - 1)] ?? 0;
  asked += 1;
  await new Promise<void>((resolve, reject) => {
    if (delay !== never) {
      setTimeout(resolve, delay);
    }
    dropped.addEventListener('abort', () => {
      reject(dropped.reason as Error);
    });
  });
  const taken = sent === current;
  const next = `${sent}+`;
  if (taken) {
    current = next;
  }
  await new Promise((resolve) => setTimeout(resolve, back));
  if (taken) {
    cookie = next;
  }
  return new Response(JSON.stringify(taken ? { access_token: next } : {}), {
    status: taken ? 201 : 401,
    headers: { 'content-type': 'application/json' },
  });
};

/** The browser's locks: by name, one holder at a time, and a queue one may tire of. */
const locks = (): Pick<LockManager, 'request'> => {
  const lines = new Map<string, (() => void)[]>();
  const request = (
    name: string,
    { signal }: LockOptions,
    run: () => Promise<unknown>,
  ): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const waiting = lines.get(name);
      const hold = (): void => {
        void run()
          .then(resolve, reject)
          .finally(() => {
            const next = lines.get(name)?.shift();
            if (next) {
              next();
            } else {
              lines.delete(name);
            }
          });
      };
      if (!waiting) {
        lines.set(name, []);
        hold();
        return;
      }
      waiting.push(hold);
      signal?.addEventListener('abort', () => {
        const place = waiting.indexOf(hold);
        if (place >= 0) {
          waiting.splice(place, 1);
          reject(signal.reason as Error);
        }
      });
    });
  return { request: request as LockManager['request'] };
};

/** Each tab's outcome once `ms` have passed: its status, or nothing while it still waits. */
const tabs = async (count: number, ms: number): Promise<(number | undefined)[]> => {
  const statuses = Array.from<number | undefined>({ length: count });
  for (let tab = 0; tab < count; tab += 1) {
    void renewSession().then((answer) => {
      statuses[tab] = answer.response?.status;
    });
  }
  await vi.advanceTimersByTimeAsync(ms);
  return statuses;
};

const startServer = (): void => {
  vi.useFakeTimers();
  installMemoryStorage();
  noteSession();
  cookie = 'a';
  current = 'a';
  asked = 0;
  delays = [20];
  returns = [0];
  client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
  globalThis.fetch = (request) => server((request as Request).signal);
  vi.stubGlobal('navigator', { locks: locks() });
  // The real one keeps its own time, which fake timers do not move.
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const patience = new AbortController();
    setTimeout(() => {
      patience.abort(new DOMException('waited too long', 'TimeoutError'));
    }, ms);
    return patience.signal;
  });
};

const stopServer = (): void => {
  globalThis.fetch = realFetch;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
};

describe('renewSession', () => {
  beforeEach(startServer);
  afterEach(stopServer);

  it('renews the tabs in turn, each with the cookie the one before was given', async () => {
    expect(await tabs(3, 1000)).toEqual([201, 201, 201]);
    expect(asked).toBe(3);
  });

  it('asks once more where there is no lock, and both tabs stay in', async () => {
    vi.stubGlobal('navigator', {});

    expect(await tabs(2, 1000)).toEqual([201, 201]);
    expect(asked).toBe(3);
  });

  it('keeps six tabs in at three seconds each, one after the other', async () => {
    delays = [3000];

    expect(await tabs(6, 60_000)).toEqual([201, 201, 201, 201, 201, 201]);
    expect(asked).toBe(6);
  });

  it('keeps three tabs in at twelve seconds each', async () => {
    delays = [12_000];

    expect(await tabs(3, 60_000)).toEqual([201, 201, 201]);
    expect(asked).toBe(3);
  });

  it('drops a request that is never answered, for the tabs behind it and for its own next try', async () => {
    delays = [never, 20];

    expect(await tabs(3, 19_000)).toEqual([undefined, undefined, undefined]);
    // The rest of the twenty seconds, then the three of them.
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked).toBe(4);
    expect(current).toBe('a+++');
  });

  it('goes without its turn after a minute, behind a tab that sleeps with the lock', async () => {
    const queue = locks();
    vi.stubGlobal('navigator', { locks: queue });
    void queue.request('naucto.session-renewal', {}, () => new Promise(() => undefined));

    expect(await tabs(1, 59_000)).toEqual([undefined]);
    expect(asked).toBe(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(asked).toBe(1);
    expect(current).toBe('a+');
  });

  it('believes a session ended after two requests, then after one', async () => {
    current = null;

    expect(await tabs(1, 1000)).toEqual([401]);
    expect(asked).toBe(2);
    expect(await tabs(1, 1000)).toEqual([401]);
    expect(asked).toBe(3);
  });

  it('asks once for a visitor who was never signed in', async () => {
    installMemoryStorage();
    current = null;

    expect(await tabs(1, 1000)).toEqual([401]);
    expect(asked).toBe(1);
  });

  it('asks nothing more of a network that does not answer', async () => {
    const fetchFails = vi.fn(() => Promise.reject(new TypeError('Failed to fetch')));
    globalThis.fetch = fetchFails;

    await Promise.all([renewSession().catch(() => undefined), vi.advanceTimersByTimeAsync(1000)]);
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

describe('replaceSession', () => {
  /** Ends the session at once, and brings the cookie of the next one back after `ms`. */
  const replacing = (ms: number): Promise<Response> => {
    const renewals = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      if (input !== 'https://api.test/auth/reauthenticate') {
        return renewals(input, init);
      }
      current = 'b';
      await new Promise((resolve) => setTimeout(resolve, ms));
      cookie = 'b';
      return new Response(null, { status: 201 });
    };
    return replaceSession('https://api.test/auth/reauthenticate');
  };

  beforeEach(startServer);
  afterEach(stopServer);

  it('keeps a renewal asked for meanwhile waiting for the new cookie', async () => {
    const replaced = replacing(3000);

    expect(await tabs(2, 2000)).toEqual([undefined, undefined]);
    expect(asked).toBe(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect((await replaced).status).toBe(201);
    // The cookie the renewals sent was the new one, and none was refused.
    expect(asked).toBe(2);
    expect(cookie).toBe('b++');
  });

  it('holds nobody up past twenty seconds, and still brings its answer', async () => {
    const replaced = replacing(30_000);

    await tabs(1, 19_000);
    expect(asked).toBe(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(asked).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await replaced).status).toBe(201);
  });

  it('hands on a request that failed, and its turn with it', async () => {
    const renewals = globalThis.fetch;
    globalThis.fetch = () => Promise.reject(new TypeError('offline'));
    await expect(replaceSession('https://api.test/auth/reauthenticate')).rejects.toThrow('offline');
    globalThis.fetch = renewals;

    expect(await tabs(1, 1000)).toEqual([201]);
  });
});
