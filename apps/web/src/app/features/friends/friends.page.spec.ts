import {
  type BlockedPersonDto,
  type FriendDto,
  type PresenceDto,
  type RecentPlayerDto,
} from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';

import { AuthStore } from '../../core/auth/auth.store';
import { PresenceStore } from '../../core/presence/presence.store';
import { qk } from '../../shared/queries/query-keys';
import { testProviders } from '../../testing/providers';
import FriendsPage from './friends.page';

function aFriend(number: number, username: string): FriendDto {
  return {
    id: uuidOf(number),
    username,
    nickname: null,
    since: '2026-10-22T12:00:00.000Z',
  };
}

function aPresence(number: number, kind: PresenceDto['kind']): PresenceDto {
  return {
    userId: uuidOf(number),
    username: '',
    nickname: null,
    kind,
    releaseId: null,
    projectId: null,
    sessionId: null,
    title: kind === 'IDLE' ? null : 'Race',
    coverUrl: null,
    players: null,
    maxPlayers: null,
    joinable: false,
    since: '2026-10-22T12:00:00.000Z',
  };
}

async function renderWith(
  friends: FriendDto[],
  presences: Record<string, PresenceDto>,
  recent: RecentPlayerDto[] = [],
  blocked: BlockedPersonDto[] = [],
): Promise<void> {
  const queries = new QueryClient();
  queries.setQueryData(qk.friends(), friends);
  queries.setQueryData(qk.recentPlayers(), recent);
  queries.setQueryData(qk.blocks(1), {
    people: blocked,
    total: blocked.length,
    page: 1,
    limit: 20,
  });
  await render(FriendsPage, {
    providers: [
      ...testProviders(),
      { provide: QueryClient, useValue: queries },
      { provide: AuthStore, useValue: { isAuthenticated: () => false, userId: () => uuidOf(1) } },
      {
        provide: PresenceStore,
        useValue: { of: (id: string) => presences[id] ?? null, load: async () => undefined },
      },
    ],
  });
}

function section(label: string): HTMLElement {
  return screen.getByText(label).parentElement!;
}

describe('FriendsPage', () => {
  it('lists a friend who is connected but idle as online, not offline', async () => {
    await renderWith([aFriend(2, 'idler'), aFriend(3, 'gone')], {
      [uuidOf(2)]: aPresence(2, 'IDLE'),
    });

    expect(within(section('Online now')).getByText('idler')).toBeTruthy();
    expect(within(section('Online now')).getByText('online')).toBeTruthy();
    expect(within(section('Online now')).queryByText('gone')).toBeNull();
  });

  it('puts friends doing something before idle ones', async () => {
    await renderWith([aFriend(2, 'idler'), aFriend(3, 'player')], {
      [uuidOf(2)]: aPresence(2, 'IDLE'),
      [uuidOf(3)]: aPresence(3, 'PLAYING'),
    });

    const names = within(section('Online now'))
      .getAllByRole('link')
      .map((link) => link.textContent?.trim())
      .filter((name) => name === 'idler' || name === 'player');
    expect(names).toEqual(['player', 'idler']);
  });

  it('sends whoever takes a slot to the session their friend hosts', async () => {
    await renderWith([aFriend(2, 'host'), aFriend(3, 'player')], {
      [uuidOf(2)]: { ...aPresence(2, 'HOSTING'), releaseId: uuidOf(5), sessionId: 'room-1' },
      [uuidOf(3)]: { ...aPresence(3, 'PLAYING'), releaseId: uuidOf(6) },
    });

    expect(screen.getByRole('link', { name: 'Take the slot' }).getAttribute('href')).toBe(
      `/play/${uuidOf(5)}?session=room-1`,
    );
    expect(screen.getByRole('link', { name: 'Join' }).getAttribute('href')).toBe(
      `/play/${uuidOf(6)}`,
    );
  });

  it('says since when an offline friend has been a friend, not when they were last seen', async () => {
    await renderWith([aFriend(3, 'gone')], {});

    expect(screen.getByText('Friends since Oct 2026')).toBeTruthy();
  });

  it('gives every friend a menu named after them, online or offline', async () => {
    await renderWith([aFriend(2, 'player'), aFriend(3, 'gone')], {
      [uuidOf(2)]: aPresence(2, 'PLAYING'),
    });
    expect(screen.getByRole('button', { name: 'More about player' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'More about gone' })).toBeNull();

    await userEvent.click(screen.getByRole('radio', { name: 'All 2' }));
    expect(screen.getByRole('button', { name: 'More about gone' })).toBeTruthy();
  });

  it('gives a menu to every recent player, with Remove for a friend and Add beside a stranger', async () => {
    const recent = (number: number, username: string, friend: boolean): RecentPlayerDto => ({
      id: uuidOf(number),
      username,
      nickname: null,
      game: 'Race',
      playedAt: '2026-10-22T12:00:00.000Z',
      friend,
    });
    await renderWith([], {}, [recent(4, 'mate', true), recent(5, 'stranger', false)]);

    expect(
      screen.getAllByRole('button', { name: /^More about/ }).map((button) => button.ariaLabel),
    ).toEqual(['More about mate', 'More about stranger']);
    expect(screen.getAllByRole('button', { name: 'Add' })).toHaveLength(1);

    const entries = async (name: string): Promise<(string | undefined)[]> => {
      await userEvent.click(screen.getByRole('button', { name: `More about ${name}` }));
      const texts = within(screen.getByRole('dialog', { name }))
        .getAllByRole('button')
        .map((entry) => entry.textContent?.trim());
      await userEvent.keyboard('{Escape}');
      return texts;
    };
    expect(await entries('mate')).toEqual(['Remove friend', 'Block']);
    expect(await entries('stranger')).toEqual(['Block']);
  });

  it('lets back someone blocked when there is nobody else on the page', async () => {
    await renderWith([], {}, [], [aFriend(6, 'grumble')]);

    await userEvent.click(screen.getByRole('radio', { name: 'Blocked 1' }));
    expect(screen.getByRole('link', { name: 'grumble' }).getAttribute('href')).toBe('/u/grumble');
    expect(screen.getByText('Blocked since Oct 2026')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Unblock grumble' })).toBeTruthy();
  });
});
