import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { DialogService, ToastService } from '@naucto/ui';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthStore } from '../../core/auth/auth.store';
import { testProviders } from '../../testing/providers';
import { PeopleReload } from './people-reload.service';
import { PersonBlock } from './person-block.service';

const JUNO = { id: uuidOf(2), username: 'juno', nickname: 'Juno' };
const BLOCK = `PUT /blocks/${JUNO.id}`;
const UNBLOCK = `DELETE /blocks/${JUNO.id}`;

const realFetch = globalThis.fetch;

describe('PersonBlock', () => {
  /** Every request made, as its method and path. */
  let asked: string[];
  /** What each is answered with: a status, or null where the server cannot be reached. */
  let answers: Record<string, number | null>;
  let confirmed: boolean;
  const suspension = signal<unknown>(null);
  const confirmDanger = vi.fn();
  const reload = vi.fn(() => Promise.resolve());
  const done = vi.fn();

  const toasts = (): string[] =>
    TestBed.inject(ToastService)
      .toasts()
      .map(({ tone, text }) => `${tone}: ${text}`);
  const said = (): Promise<void> =>
    vi.waitFor(() => {
      expect(toasts()).not.toEqual([]);
    });

  beforeEach(async () => {
    asked = [];
    answers = {};
    confirmed = true;
    suspension.set(null);
    reload.mockClear();
    done.mockReset();
    confirmDanger.mockReset().mockImplementation(() => Promise.resolve(confirmed));
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = (input: RequestInfo | URL): Promise<Response> => {
      const request = new Request(input);
      const key = `${request.method} ${new URL(request.url).pathname}`;
      asked.push(key);
      const status = answers[key];
      if (status === null) {
        return Promise.reject(new TypeError('no network'));
      }
      return Promise.resolve(
        status === undefined
          ? new Response(null, { status: 204 })
          : Response.json({ message: 'boom' }, { status }),
      );
    };
    TestBed.configureTestingModule({
      providers: [
        ...testProviders(),
        { provide: AuthStore, useValue: { isAuthenticated: () => true, suspension } },
        { provide: DialogService, useValue: { confirmDanger } },
        { provide: PeopleReload, useValue: { reload } },
      ],
    });
    await firstValueFrom(TestBed.inject(TranslocoService).load('en'));
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('asks first, saying what stays and how to undo it', async () => {
    TestBed.inject(PersonBlock).ask(JUNO, done);
    await said();

    expect(confirmDanger).toHaveBeenCalledWith({
      title: 'Block Juno?',
      message:
        'Juno is not told about the block. You both stay on the projects you share, and they still see you in one when you are there together.\n\nYou can unblock them at any time under Blocked on your Friends page.',
      confirmLabel: 'Block',
    });
    expect(asked).toEqual([BLOCK]);
    expect(toasts()).toEqual(['success: Juno is blocked']);
    expect(done).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('asks the server nothing when the viewer backs out', async () => {
    confirmed = false;
    TestBed.inject(PersonBlock).ask(JUNO, done);
    await vi.waitFor(() => {
      expect(confirmDanger).toHaveBeenCalled();
    });
    await new Promise((resolve) => setTimeout(resolve));

    expect(asked).toEqual([]);
    expect(done).not.toHaveBeenCalled();
  });

  it.each([
    [404, 'Could not block Juno. Try again later.'],
    [500, 'Could not block Juno. Try again later.'],
    [null, 'Could not block Juno. Try again later.'],
    [429, 'You blocked a lot of people in a minute. Wait a little, then try again.'],
  ])('says a block that failed and changes nothing (%s)', async (status, text) => {
    answers[BLOCK] = status;
    TestBed.inject(PersonBlock).ask(JUNO, done);
    await said();

    expect(asked).toEqual([BLOCK]);
    expect(toasts()).toEqual([`error: ${text}`]);
    expect(done).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('unblocks at once, and resolves when the screens were read again', async () => {
    await TestBed.inject(PersonBlock).unblock(JUNO, done);

    expect(confirmDanger).not.toHaveBeenCalled();
    expect(asked).toEqual([UNBLOCK]);
    expect(toasts()).toEqual(['success: Juno is unblocked']);
    expect(done).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('says an unblock that failed, and leaves the person blocked', async () => {
    answers[UNBLOCK] = 502;
    await TestBed.inject(PersonBlock).unblock(JUNO, done);

    expect(toasts()).toEqual(['error: Could not unblock Juno. Try again later.']);
    expect(done).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('tells a suspended account why, before asking anything', async () => {
    suspension.set({ since: '2026-11-20T09:30:00.000Z', until: null });
    TestBed.inject(PersonBlock).ask(JUNO, done);
    await TestBed.inject(PersonBlock).unblock(JUNO, done);

    expect(confirmDanger).not.toHaveBeenCalled();
    expect(asked).toEqual([]);
    expect(toasts().every((text) => text.startsWith('warning'))).toBe(true);
  });
});
