import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { client, type FriendDto } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { type ConfirmTexts, DialogService, ToastService } from '@naucto/ui';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { firstValueFrom } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthStore } from '../../core/auth/auth.store';
import { testProviders } from '../../testing/providers';
import { qk } from '../queries/query-keys';
import { FriendRemoval } from './friend-removal.service';

const friend = (number: number, username: string, nickname: string | null = null): FriendDto => ({
  id: uuidOf(number),
  username,
  nickname,
  since: '2026-02-01T10:00:00.000Z',
});
const JUNO = friend(2, 'juno', 'Juno');
const WREN = friend(3, 'wren');

const realFetch = globalThis.fetch;

describe('FriendRemoval', () => {
  /** Every request made, as its method and path. */
  let asked: string[];
  let reply: () => Response;
  let answer: boolean;
  const suspension = signal<unknown>(null);
  const confirmDanger = vi.fn<(texts: Omit<ConfirmTexts, 'danger'>) => Promise<boolean>>();
  const onRemoved = vi.fn();

  const friends = (): string[] =>
    (TestBed.inject(QueryClient).getQueryData<FriendDto[]>(qk.friends()) ?? []).map(
      (each) => each.username,
    );
  const friendship = (): unknown =>
    TestBed.inject(QueryClient).getQueryData(qk.friendship(JUNO.id));
  const toasts = (): { tone: string; text: string }[] =>
    TestBed.inject(ToastService)
      .toasts()
      .map(({ tone, text }) => ({ tone, text }));

  beforeEach(async () => {
    asked = [];
    answer = true;
    reply = () => new Response(null, { status: 204 });
    suspension.set(null);
    onRemoved.mockReset();
    confirmDanger.mockReset().mockImplementation(() => Promise.resolve(answer));
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = (input: RequestInfo | URL): Promise<Response> => {
      const request = new Request(input);
      asked.push(`${request.method} ${new URL(request.url).pathname}`);
      return Promise.resolve(reply());
    };
    TestBed.configureTestingModule({
      providers: [
        ...testProviders(),
        { provide: AuthStore, useValue: { isAuthenticated: () => true, suspension } },
        { provide: DialogService, useValue: { confirmDanger } },
      ],
    });
    await firstValueFrom(TestBed.inject(TranslocoService).load('en'));
    const queries = TestBed.inject(QueryClient);
    queries.setQueryData(qk.friends(), [JUNO, WREN]);
    queries.setQueryData(qk.friendship(JUNO.id), { status: 'FRIENDS' });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('asks by the name the friend shows, with no label over the title that repeats it', async () => {
    TestBed.inject(FriendRemoval).ask(JUNO, onRemoved);
    await vi.waitFor(() => {
      expect(onRemoved).toHaveBeenCalled();
    });

    expect(confirmDanger).toHaveBeenCalledWith({
      title: 'Remove Juno?',
      message:
        'Juno leaves your friends, and you leave theirs.\n\nBeing friends again takes a new request.',
      confirmLabel: 'Remove',
    });
  });

  it('takes the friend off the list and ends the friendship once the server did', async () => {
    TestBed.inject(FriendRemoval).ask(JUNO, onRemoved);
    await vi.waitFor(() => {
      expect(onRemoved).toHaveBeenCalledTimes(1);
    });

    expect(asked).toEqual([`DELETE /friends/${JUNO.id}`]);
    expect(friends()).toEqual(['wren']);
    expect(friendship()).toEqual({ status: 'NONE' });
    expect(toasts()).toEqual([{ tone: 'success', text: 'Juno is no longer your friend' }]);
  });

  it('leaves the friendship to be read again by the next page that shows it', async () => {
    TestBed.inject(FriendRemoval).ask(JUNO, onRemoved);
    await vi.waitFor(() => {
      expect(onRemoved).toHaveBeenCalled();
    });

    const query = TestBed.inject(QueryClient)
      .getQueryCache()
      .find({ queryKey: qk.friendship(JUNO.id) });
    expect(query?.isStaleByTime(30_000)).toBe(true);
  });

  it('asks the server nothing when the viewer backs out', async () => {
    answer = false;
    TestBed.inject(FriendRemoval).ask(JUNO, onRemoved);
    await vi.waitFor(() => {
      expect(confirmDanger).toHaveBeenCalled();
    });
    await new Promise((resolve) => setTimeout(resolve));

    expect(asked).toEqual([]);
    expect(friends()).toEqual(['juno', 'wren']);
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('says a failure and changes nothing', async () => {
    reply = () => Response.json({ message: 'boom' }, { status: 500 });
    TestBed.inject(FriendRemoval).ask(JUNO, onRemoved);
    await vi.waitFor(() => {
      expect(toasts()).toEqual([
        { tone: 'error', text: 'Could not remove Juno. Nothing changed.' },
      ]);
    });

    expect(friends()).toEqual(['juno', 'wren']);
    expect(friendship()).toEqual({ status: 'FRIENDS' });
    expect(onRemoved).not.toHaveBeenCalled();
  });

  it('takes off a friend who had already removed the viewer', async () => {
    reply = () => Response.json({ message: 'Friendship not found' }, { status: 404 });
    TestBed.inject(FriendRemoval).ask(JUNO, onRemoved);
    await vi.waitFor(() => {
      expect(onRemoved).toHaveBeenCalled();
    });

    expect(friends()).toEqual(['wren']);
    expect(friendship()).toEqual({ status: 'NONE' });
  });

  it('tells a suspended account why, before asking anything', () => {
    suspension.set({ since: '2026-11-20T09:30:00.000Z', until: null });
    TestBed.inject(FriendRemoval).ask(JUNO, onRemoved);

    expect(confirmDanger).not.toHaveBeenCalled();
    expect(toasts().map(({ tone }) => tone)).toEqual(['warning']);
  });
});
