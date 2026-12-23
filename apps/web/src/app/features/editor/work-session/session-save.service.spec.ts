import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { HostElectionService } from './host-election.service';
import { type SessionProject, SessionSaveService } from './session-save.service';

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

    void saves.save({ keepalive: true });
    await vi.advanceTimersByTimeAsync(0);
    expect(sent).toBe(1);
  });
});
