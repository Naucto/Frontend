import { TestBed } from '@angular/core/testing';
import { uuidOf } from '@naucto/api-client/testing';
import { QueryClient, QueryObserver } from '@tanstack/angular-query-experimental';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthStore } from '../../core/auth/auth.store';
import { testProviders } from '../../testing/providers';
import { qk } from '../queries/query-keys';
import { PeopleReload } from './people-reload.service';

const ME = uuidOf(1);
const GAME = uuidOf(5);

/** Every place a person can be remembered in, by the name it has in the rule (`AGENTS.md`). */
const HOLDING_PEOPLE: Record<string, readonly unknown[]> = {
  friends: qk.friends(),
  requests: qk.friendRequests(),
  'recent players': qk.recentPlayers(),
  blocked: qk.blocks(1),
  friendship: qk.friendship(uuidOf(2)),
  'people search': qk.searchPeople('ju', 5),
  'search panel': qk.searchSuggest('ju', false, true),
  profile: qk.profile('juno'),
  'a profile shelf': qk.profileCollabs(uuidOf(2)),
  comments: qk.comments(GAME, 1),
  hub: qk.hubFeed(ME),
  'hub results': qk.hubResults({ search: 'ju' }),
  releases: qk.releases({ page: 1 }),
  'a game': qk.release(GAME),
  collections: qk.collectionsPage({ page: 1 }),
  'a collection': qk.collection(uuidOf(6), ME),
  sessions: qk.openSessions(),
  'a session': qk.session(uuidOf(8), null),
  projects: qk.myProjects({ page: 1 }),
};

describe('PeopleReload', () => {
  let queries: QueryClient;
  let other: BroadcastChannel;
  let stop: (() => void)[];

  /** What is on screen: read once already, and again whenever it is asked for. */
  function onScreen(queryKey: readonly unknown[]): () => Promise<string> {
    const queryFn = vi.fn(() => Promise.resolve('read again'));
    queries.setQueryData(queryKey, 'remembered');
    stop.push(
      new QueryObserver(queries, { queryKey, queryFn, staleTime: Infinity }).subscribe(
        () => undefined,
      ),
    );
    return queryFn;
  }

  beforeEach(() => {
    stop = [];
    other = new BroadcastChannel('naucto-people');
    TestBed.configureTestingModule({
      providers: [...testProviders(), { provide: AuthStore, useValue: { userId: () => ME } }],
    });
    queries = TestBed.inject(QueryClient);
  });

  afterEach(() => {
    stop.forEach((unsubscribe) => {
      unsubscribe();
    });
    other.close();
  });

  it.each(Object.entries(HOLDING_PEOPLE))(
    'forgets what was left behind and reads again what is shown: %s',
    async (_, key) => {
      queries.setQueryData(key, 'remembered');
      await TestBed.inject(PeopleReload).reload();
      expect(queries.getQueryData(key)).toBeUndefined();

      const read = onScreen(key);
      await TestBed.inject(PeopleReload).reload();
      expect(read).toHaveBeenCalledTimes(1);
      expect(queries.getQueryData(key)).toBe('read again');
    },
  );

  it('leaves alone what names nobody', async () => {
    const keys = [qk.me(), qk.passwordPolicy(), qk.projectVersions(GAME), qk.userAvatar(ME)];
    keys.forEach((key) => {
      queries.setQueryData(key, 'remembered');
    });
    await TestBed.inject(PeopleReload).reload();

    expect(keys.map((key) => queries.getQueryData<string>(key))).toEqual(
      keys.map(() => 'remembered'),
    );
  });

  it('does not keep an answer that was asked for before', async () => {
    const answers = ['before', 'after'];
    let first = (): void => undefined;
    const queryFn = vi.fn(async () => {
      const answer = answers.shift() ?? '';
      if (answer === 'before') {
        await new Promise<void>((resolve) => {
          first = resolve;
        });
      }
      return answer;
    });
    stop.push(
      new QueryObserver(queries, { queryKey: qk.friends(), queryFn }).subscribe(() => undefined),
    );
    await vi.waitFor(() => {
      expect(queryFn).toHaveBeenCalledTimes(1);
    });

    await TestBed.inject(PeopleReload).reload();
    first();
    await new Promise((resolve) => setTimeout(resolve));
    expect(queries.getQueryData(qk.friends())).toBe('after');
  });

  it('tells the other tabs, and does the same when one of them tells it', async () => {
    const heard = vi.fn();
    other.onmessage = ({ data }): void => {
      heard(data);
    };
    const people = TestBed.inject(PeopleReload);
    await people.reload();
    await vi.waitFor(() => {
      expect(heard).toHaveBeenCalledWith({ account: ME });
    });
    expect(people.runs()).toBe(1);

    queries.setQueryData(qk.friends(), 'remembered');
    other.postMessage({ account: uuidOf(9) });
    other.postMessage({ account: ME });
    await vi.waitFor(() => {
      expect(queries.getQueryData(qk.friends())).toBeUndefined();
    });
    // The tab of another account said nothing about this one.
    expect(people.runs()).toBe(2);
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
