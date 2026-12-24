import { Dialog } from '@angular/cdk/dialog';
import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { AuthStore } from '../../../core/auth/auth.store';
import { HostElectionService } from './host-election.service';
import { LOAD_ORIGIN, type SessionProject, SessionSaveService } from './session-save.service';

const realFetch = globalThis.fetch;
const QUIET_MS = 3000;

describe('SessionSaveService, around a deletion', () => {
  let doc: Y.Doc;
  let sent: number;
  let answer: () => void;

  const service = (): SessionSaveService => {
    const saves = TestBed.inject(SessionSaveService);
    saves.attach({
      doc,
      id: uuidOf(7),
      project: signal<SessionProject | null>(null),
      ready: signal(true),
      preview: signal<string | null>(null),
      foreign: signal(false),
      away: signal(false),
      mergeStored: () => Promise.resolve(),
      keepAside: () => Promise.resolve(),
      keepHere: () => undefined,
      noteStored: () => undefined,
      snapshot: () => new Blob(['doc']),
    });
    return saves;
  };
  const edit = (): void => {
    doc.getMap('game').set('score', Math.random());
  };

  beforeEach(() => {
    vi.useFakeTimers();
    doc = new Y.Doc();
    sent = 0;
    TestBed.configureTestingModule({
      providers: [
        SessionSaveService,
        { provide: QueryClient, useValue: new QueryClient() },
        { provide: HostElectionService, useValue: { isHost: () => true } },
        { provide: AuthStore, useValue: { isAuthenticated: () => true } },
      ],
    });
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = () => {
      sent += 1;
      return new Promise((resolve) => {
        answer = () => {
          resolve(
            new Response('{}', { status: 201, headers: { 'content-type': 'application/json' } }),
          );
        };
      });
    };
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.useRealTimers();
  });

  it('waits for the save being sent, and starts none meanwhile or after', async () => {
    const saves = service();
    edit();
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(sent).toBe(1);

    const run = vi.fn(() => Promise.resolve());
    const done = saves.withoutSaving(run);
    edit();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).not.toHaveBeenCalled();
    answer();
    await done;
    expect(run).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(10 * QUIET_MS);
    await saves.save({ force: true });
    expect(sent).toBe(1);
  });

  it('makes up for the save that fell due once what held it has failed', async () => {
    const saves = service();
    edit();
    const failed = expect(
      saves.withoutSaving(async () => {
        await vi.advanceTimersByTimeAsync(2 * QUIET_MS);
        throw new Error('refused');
      }),
    ).rejects.toThrow('refused');
    await failed;
    expect(sent).toBe(0);

    await vi.advanceTimersByTimeAsync(QUIET_MS);
    expect(sent).toBe(1);
  });

  it('gives up on a save that is never answered, and runs nothing', async () => {
    vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
      const limit = new AbortController();
      setTimeout(() => {
        limit.abort(new DOMException('too long', 'TimeoutError'));
      }, ms);
      return limit.signal;
    });
    const saves = service();
    edit();
    await vi.advanceTimersByTimeAsync(QUIET_MS);
    const run = vi.fn(() => Promise.resolve());

    const failed = expect(saves.withoutSaving(run)).rejects.toThrow('too long');
    await vi.advanceTimersByTimeAsync(10_000);
    await failed;
    answer();
    await vi.advanceTimersByTimeAsync(0);
    expect(run).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('still saves a page that goes away meanwhile', async () => {
    const saves = service();
    edit();
    void saves.withoutSaving(() => new Promise(() => undefined));
    await saves.save();
    expect(sent).toBe(0);

    saves.saveGoingAway();
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toBe(1);
  });
});

describe('SessionSaveService, once signed out', () => {
  const openDialogs: unknown[] = [];
  const expired = signal(false);
  let signedIn: boolean;
  let hosts: boolean;
  let status: number;
  const repeatSessionExpired = vi.fn();
  let doc: Y.Doc;
  let saves: SessionSaveService;

  const edit = async (from = doc): Promise<void> => {
    from.getMap('game').set('score', Math.random());
    if (from !== doc) {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(from));
    }
    await vi.advanceTimersByTimeAsync(QUIET_MS);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    doc = new Y.Doc();
    openDialogs.length = 0;
    expired.set(false);
    signedIn = false;
    hosts = true;
    status = 401;
    repeatSessionExpired.mockClear();
    TestBed.configureTestingModule({
      providers: [
        SessionSaveService,
        { provide: QueryClient, useValue: new QueryClient() },
        { provide: HostElectionService, useValue: { isHost: () => hosts } },
        { provide: Dialog, useValue: { openDialogs } },
        {
          provide: AuthStore,
          useValue: {
            isAuthenticated: () => signedIn,
            sessionExpired: expired,
            repeatSessionExpired,
          },
        },
      ],
    });
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = () =>
      Promise.resolve(
        new Response('{}', { status, headers: { 'content-type': 'application/json' } }),
      );
    saves = TestBed.inject(SessionSaveService);
    saves.attach({
      doc,
      id: uuidOf(7),
      project: signal<SessionProject | null>(null),
      ready: signal(true),
      preview: signal<string | null>(null),
      foreign: signal(false),
      away: signal(false),
      mergeStored: () => Promise.resolve(),
      keepAside: () => Promise.resolve(),
      keepHere: () => undefined,
      noteStored: () => undefined,
      snapshot: () => new Blob(['doc']),
    });
    saves.startAutosave();
  });
  afterEach(() => {
    saves.stop();
    globalThis.fetch = realFetch;
    vi.useRealTimers();
  });

  it('asks again once for each save the person brings about, not for those of the timer', async () => {
    await edit();
    expect(repeatSessionExpired).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(repeatSessionExpired).toHaveBeenCalledTimes(1);

    await edit();
    expect(repeatSessionExpired).toHaveBeenCalledTimes(2);
  });

  it('does not ask twice for the save that met the end of the session', async () => {
    expired.set(true);
    await edit();
    expired.set(false);
    await vi.advanceTimersByTimeAsync(20 * 60_000);

    expect(repeatSessionExpired).not.toHaveBeenCalled();
  });

  it('asks nothing for what a peer changed', async () => {
    await edit(new Y.Doc());

    expect(saves.saveFailed()).toBe(true);
    expect(repeatSessionExpired).not.toHaveBeenCalled();
  });

  it('waits for the next refused save while a dialog is open', async () => {
    openDialogs.push({});
    await edit();
    expect(repeatSessionExpired).not.toHaveBeenCalled();

    openDialogs.length = 0;
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(repeatSessionExpired).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['refused for another reason', 502, false],
    ['refused to somebody signed in', 401, true],
  ])('asks nothing for a save %s', async (_name, answered, inside) => {
    status = answered;
    signedIn = inside;
    await edit();

    expect(saves.saveFailed()).toBe(true);
    expect(repeatSessionExpired).not.toHaveBeenCalled();
  });

  it('asks a guest too, whose edits it sends nowhere, once for each pause', async () => {
    hosts = false;
    await edit();
    expect(repeatSessionExpired).toHaveBeenCalledTimes(1);
    expect(saves.saveFailed()).toBe(false);
    await edit(new Y.Doc());
    expect(repeatSessionExpired).toHaveBeenCalledTimes(1);

    signedIn = true;
    await edit();
    expect(repeatSessionExpired).toHaveBeenCalledTimes(1);
  });

  it('asks nothing for the last save of an editor being left', async () => {
    doc.getMap('game').set('score', 1);
    saves.stop();
    await saves.save().catch(() => undefined);

    expect(repeatSessionExpired).not.toHaveBeenCalled();
  });
});

/** One account on two computers: the server names it host, and so it hosts from both. */
describe('SessionSaveService, two hosting at once', () => {
  const PEER = 'the other computer';

  beforeEach(() => {
    vi.useFakeTimers();
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.useRealTimers();
  });

  it('ends with the work of both in the stored game', async () => {
    let stored = new Uint8Array();
    const docs = [new Y.Doc(), new Y.Doc()];
    let sender: Y.Doc | undefined;
    globalThis.fetch = () => {
      stored = Y.encodeStateAsUpdate(sender!) as Uint8Array<ArrayBuffer>;
      return Promise.resolve(
        new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } }),
      );
    };
    docs.forEach((doc, index) => {
      const saves = Injector.create({
        providers: [
          SessionSaveService,
          { provide: QueryClient, useValue: new QueryClient() },
          { provide: HostElectionService, useValue: { isHost: () => true } },
          { provide: AuthStore, useValue: { isAuthenticated: () => true } },
          { provide: Dialog, useValue: { openDialogs: [] } },
        ],
      }).get(SessionSaveService);
      saves.attach({
        doc,
        id: uuidOf(7),
        project: signal<SessionProject | null>(null),
        ready: signal(true),
        preview: signal<string | null>(null),
        foreign: signal(false),
        away: signal(false),
        keepAside: () => Promise.resolve(),
        keepHere: () => undefined,
        noteStored: () => undefined,
        mergeStored: () => {
          if (stored.length) {
            Y.applyUpdate(doc, stored, LOAD_ORIGIN);
          }
          return Promise.resolve();
        },
        snapshot: () => {
          sender = doc;
          return new Blob(['doc']);
        },
      });
      // Half a second apart, by whatever way they reach each other.
      doc.on('update', (update: Uint8Array, origin: unknown) => {
        if (origin !== PEER) {
          setTimeout(() => {
            Y.applyUpdate(docs[1 - index]!, update, PEER);
          }, 500);
        }
      });
    });

    docs[0]!.getMap('game').set('left', 1);
    docs[1]!.getMap('game').set('right', 1);
    await vi.advanceTimersByTimeAsync(20_000);

    const seen = new Y.Doc();
    Y.applyUpdate(seen, stored);
    expect(seen.getMap('game').toJSON()).toEqual({ left: 1, right: 1 });
  });
});
