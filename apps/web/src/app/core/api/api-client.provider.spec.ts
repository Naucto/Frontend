import { Blob as NodeBlob } from 'node:buffer';

import { ApplicationInitStatus } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { client } from '@naucto/api-client';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthStore } from '../auth/auth.store';
import { AppConfigService } from '../config/app-config';
import { FeaturesService } from '../config/features.service';
import { provideApiClient } from './api-client.provider';

interface Call {
  path: string;
  method: string;
  authorization: string | null;
  body: string;
}

const calls: Call[] = [];
const answered = new Map<string, number>();
const refresh = vi.fn(() => Promise.resolve('fresh'));
let inMemory: string | null = 'stale';
let userId = 'lena';

const realFetch = globalThis.fetch;

/** Answers 401 once per path — an expired token — and 200 to anything asked a second time. */
async function answer(request: Request): Promise<Response> {
  const path = new URL(request.url).pathname;
  calls.push({
    path,
    method: request.method,
    authorization: request.headers.get('Authorization'),
    body: await request.text(),
  });
  const seen = (answered.get(path) ?? 0) + 1;
  answered.set(path, seen);
  const status = seen === 1 && path !== '/auth/refresh' ? 401 : 200;
  return new Response('{}', { status, headers: { 'content-type': 'application/json' } });
}

describe('provideApiClient', () => {
  // The generated client is a singleton, so a second registration would run the interceptor twice;
  // one TestBed for the file is what keeps a retry to one extra request.
  beforeAll(async () => {
    TestBed.configureTestingModule({
      providers: [
        provideApiClient(),
        {
          provide: AppConfigService,
          useValue: {
            config: () => ({ apiUrl: 'https://api.test' }),
            load: () => Promise.resolve(),
          },
        },
        {
          provide: AuthStore,
          useValue: {
            accessToken: () => inMemory,
            userId: () => userId,
            refresh,
            bootstrap: () => Promise.resolve(),
          },
        },
        { provide: FeaturesService, useValue: { load: () => Promise.resolve() } },
      ],
    });
    await TestBed.inject(ApplicationInitStatus).donePromise;
  });

  afterAll(() => {
    globalThis.fetch = realFetch;
    TestBed.resetTestingModule();
  });

  beforeEach(() => {
    calls.length = 0;
    answered.clear();
    refresh.mockClear();
    inMemory = 'stale';
    userId = 'lena';
    globalThis.fetch = answer as unknown as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('re-sends a request that carried a body, once the token is refreshed', async () => {
    const res = await client.post({ url: '/friends/requests', body: { username: 'bob' } });

    expect(res.response?.status).toBe(200);
    expect(calls).toEqual([
      {
        path: '/friends/requests',
        method: 'POST',
        authorization: 'Bearer stale',
        body: '{"username":"bob"}',
      },
      {
        path: '/friends/requests',
        method: 'POST',
        authorization: 'Bearer fresh',
        body: '{"username":"bob"}',
      },
    ]);
  });

  describe('sends again a body its headers describe', () => {
    /** What `read` makes of the second request, as the server would, the first being turned away. */
    const second = async <T>(
      send: () => Promise<unknown>,
      read: (request: Request) => Promise<T>,
    ): Promise<T> => {
      const taken: T[] = [];
      let first = true;
      globalThis.fetch = (async (request: Request) => {
        if (first) {
          first = false;
          await request.arrayBuffer();
          return new Response('{}', { status: 401 });
        }
        taken.push(await read(request));
        return new Response('{}', { headers: { 'content-type': 'application/json' } });
      }) as unknown as typeof fetch;
      await send();
      expect(taken).toHaveLength(1);
      return taken[0] as T;
    };

    it('a file, with the boundary it is cut with this time', async () => {
      // jsdom's form is not one the runner's own `Request` can write out.
      const Form = (await new Response(new URLSearchParams()).formData())
        .constructor as typeof FormData;
      const send = (): Promise<unknown> =>
        client.patch({
          url: '/projects/some-id/content',
          body: new Form(),
          bodySerializer: () => {
            const form = new Form();
            form.append('file', new NodeBlob(['the game']) as Blob, 'game.ncto');
            return form;
          },
          headers: { 'Content-Type': null },
        });

      const file = await second(send, async (request) => (await request.formData()).get('file'));

      expect(await (file as File).text()).toBe('the game');
      expect((file as File).name).toBe('game.ncto');
    });

    it('JSON, still called so', async () => {
      const send = (): Promise<unknown> =>
        client.post({ url: '/friends/requests', body: { username: 'bob' } });

      const [type, body] = await second(
        send,
        async (request): Promise<[string | null, unknown]> => [
          request.headers.get('content-type'),
          await request.json(),
        ],
      );

      expect(type).toBe('application/json');
      expect(body).toEqual({ username: 'bob' });
    });

    it('bytes sent as they are, under the type the caller gave', async () => {
      const send = (): Promise<unknown> =>
        client.post({
          url: '/somewhere',
          body: 'raw',
          bodySerializer: null,
          headers: { 'Content-Type': 'text/plain' },
        });

      const [type, body] = await second(send, async (request): Promise<[string | null, string]> => [
        request.headers.get('content-type'),
        await request.text(),
      ]);

      expect(type).toBe('text/plain');
      expect(body).toBe('raw');
    });
  });

  it('keeps the caller’s signal on the request it sends again', async () => {
    const limit = new AbortController();
    const signals: AbortSignal[] = [];
    globalThis.fetch = ((request: Request) => {
      signals.push(request.signal);
      return answer(request);
    }) as unknown as typeof fetch;

    await client.post({ url: '/friends/requests', body: {}, signal: limit.signal });
    limit.abort();

    expect(signals.map((signal) => signal.aborted)).toEqual([true, true]);
  });

  it('never sends it again as somebody who signed in meanwhile', async () => {
    refresh.mockImplementationOnce(() => {
      userId = 'marc';
      return Promise.resolve('fresh');
    });

    const res = await client.post({ url: '/friends/requests', body: { username: 'bob' } });

    expect(res.response?.status).toBe(401);
    expect(calls).toHaveLength(1);
  });

  it('sends it again the way the caller had it sent', async () => {
    const sent = vi.fn(answer);

    await client.post({
      url: '/auth/reauthenticate',
      body: {},
      fetch: sent as unknown as typeof fetch,
    });

    expect(sent).toHaveBeenCalledTimes(2);
  });

  it('leaves a 401 alone while there is no token in memory to refresh', async () => {
    inMemory = null;

    const res = await client.post({ url: '/friends/requests', body: { username: 'bob' } });

    expect(res.response?.status).toBe(401);
    expect(refresh).not.toHaveBeenCalled();
    expect(calls).toHaveLength(1);
  });

  it.each([
    '/auth/password',
    '/auth/reauthenticate',
    '/auth/links',
    '/auth/links/some-id',
    '/auth/logout/others',
  ])('refreshes an expired token on %s, which needs a session', async (url) => {
    const res = await client.post({ url, body: {} });

    expect(res.response?.status).toBe(200);
    expect(refresh).toHaveBeenCalledOnce();
    expect(calls.map((call) => call.authorization)).toEqual(['Bearer stale', 'Bearer fresh']);
  });

  it.each(['/auth/login', '/auth/pending-link'])(
    'leaves a 401 from %s alone, so a dead refresh cannot loop',
    async (url) => {
      const res = await client.post({ url, body: {} });

      expect(res.response?.status).toBe(401);
      expect(refresh).not.toHaveBeenCalled();
      expect(calls).toHaveLength(1);
    },
  );
});
