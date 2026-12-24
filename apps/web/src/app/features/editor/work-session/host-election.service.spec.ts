import { Injector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthStore } from '../../../core/auth/auth.store';
import { HostElectionService } from './host-election.service';
import { SessionPresenceService } from './session-presence.service';

const realFetch = globalThis.fetch;
const GAME = uuidOf(7);
const [ME, HOST, OTHER] = [uuidOf(1), uuidOf(2), uuidOf(3)];

/**
 * The server elects: among the accounts present it keeps the recorded host, or takes the one
 * whose id sorts first. A client never orders ids to guess the answer; it says who left and asks.
 */
describe('HostElectionService', () => {
  /** Who the server believes is in the session and hosts it, and how it elects when the host goes. */
  let server: { hostId: string; users: string[]; elect: (users: string[]) => string | undefined };
  let kicked: string[];
  let asked: number;
  let reader: string | null;
  let peers: number;
  /** In the room and signed in, and in the room signed out. */
  let here: string[];
  let out: string[];
  let election: HostElectionService;
  const promoted = vi.fn();

  beforeEach(() => {
    server = { hostId: HOST, users: [ME, HOST, OTHER], elect: (users) => [...users].sort()[0] };
    kicked = [];
    asked = 0;
    reader = ME;
    peers = 3;
    here = [];
    out = [];
    promoted.mockClear();
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
      asked += 1;
      const request = input instanceof Request ? input : new Request(input);
      const { pathname } = new URL(request.url);
      if (pathname === `/work-sessions/kick/${GAME}`) {
        const { userId } = (await request.json()) as { userId: string };
        kicked.push(userId);
        server.users = server.users.filter((user) => user !== userId);
        if (server.hostId === userId) {
          server.hostId = server.elect(server.users) ?? userId;
        }
        return Response.json({});
      }
      if (pathname === `/work-sessions/info/${GAME}`) {
        return Response.json({
          hostId: server.hostId,
          users: server.users,
          project: GAME,
          startedAt: '',
        });
      }
      return Response.json({ message: 'unexpected' }, { status: 500 });
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        HostElectionService,
        { provide: AuthStore, useValue: { userId: () => reader } },
        {
          provide: SessionPresenceService,
          useValue: {
            peerCount: () => peers,
            isPresent: (user: string) => here.includes(user),
            isSignedOut: (user: string) => out.includes(user),
          },
        },
      ],
    });
    election = TestBed.inject(HostElectionService);
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('hosts when the server named this account at join, and not when it named another', () => {
    election.start(GAME, ME, promoted);
    expect(election.isHost()).toBe(true);

    election.start(GAME, HOST, promoted);
    expect(election.isHost()).toBe(false);
  });

  it('tells the server the host left, and takes over when the server names this account', async () => {
    election.start(GAME, HOST, promoted);

    await election.onPeersLeft([{ userId: HOST, name: 'louis' }]);

    // Told once as a guest and once more as the new host: nobody else is taken out.
    expect([...new Set(kicked)]).toEqual([HOST]);
    expect(election.isHost()).toBe(true);
    expect(promoted).toHaveBeenCalledTimes(1);
  });

  it('stays a guest when the server names another account, whatever the ids look like', async () => {
    // The server's choice is its own: here it is not the id a client would sort first.
    server.elect = () => OTHER;
    election.start(GAME, HOST, promoted);

    await election.onPeersLeft([{ userId: HOST, name: 'louis' }]);

    expect(kicked).toEqual([HOST]);
    expect(election.isHost()).toBe(false);
    expect(promoted).not.toHaveBeenCalled();
  });

  it('leaves a guest who is gone to the host: a guest that is not host kicks nobody else', async () => {
    election.start(GAME, HOST, promoted);

    await election.onPeersLeft([{ userId: OTHER, name: 'thea' }]);

    expect(kicked).toEqual([]);
    expect(election.isHost()).toBe(false);
  });

  it('as host, takes out of the session every account that left, and nothing that named none', async () => {
    election.start(GAME, ME, promoted);

    await election.onPeersLeft([
      { userId: HOST, name: 'louis' },
      { name: 'a client that named no account' },
      { userId: ME, name: 'another tab of this account' },
    ]);

    expect(kicked).toEqual([HOST]);
    expect(election.isHost()).toBe(true);
  });

  it('alone in the room, clears whoever the server still lists and hosts', async () => {
    election.start(GAME, HOST, promoted);
    peers = 1;
    server.hostId = HOST;
    server.users = [ME, HOST, OTHER];

    await election.onPeersLeft([{ userId: OTHER, name: 'thea' }]);

    expect(kicked).toEqual([HOST, OTHER]);
    expect(election.isHost()).toBe(true);
    expect(promoted).toHaveBeenCalledTimes(1);
  });

  describe('while the host is in the room, signed out', () => {
    const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
    beforeEach(() => {
      vi.useFakeTimers();
      here = [ME, OTHER];
      out = [HOST];
      election.start(GAME, HOST, promoted);
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('takes over at once, by the election of a host that left', async () => {
      election.checkHost();
      await settle();

      expect(new Set(kicked)).toEqual(new Set([HOST]));
      expect(election.isHost()).toBe(true);
      expect(promoted).toHaveBeenCalledTimes(1);
    });

    it('leaves alone a host that is signed in', async () => {
      here = [ME, HOST];
      out = [];
      election.checkHost();
      await settle(20_000);
      expect(asked).toBe(0);
    });

    it('asks again when the server did not answer, and not at every move in the room', async () => {
      const server = globalThis.fetch;
      let tried = 0;
      globalThis.fetch = () => {
        tried += 1;
        return Promise.resolve(Response.json({ message: 'Bad gateway' }, { status: 502 }));
      };
      election.checkHost();
      await settle();
      const once = tried;
      for (let move = 0; move < 50; move += 1) {
        election.checkHost();
      }
      await settle();
      expect(tried).toBe(once);

      globalThis.fetch = server;
      await settle(5000);
      expect(election.isHost()).toBe(true);
    });

    it('takes over again from the same host, put out a second time', async () => {
      server.elect = () => HOST;
      election.checkHost();
      await settle();
      const once = asked;
      here = [ME, OTHER, HOST];
      out = [];
      election.checkHost();
      expect(asked).toBe(once);

      out = [HOST];
      here = [ME, OTHER];
      server.elect = () => ME;
      election.checkHost();
      await settle();
      expect(election.isHost()).toBe(true);
    });

    it('takes over from the next host too, put out before anything else moved', async () => {
      server.elect = (users) => (users.includes(OTHER) ? OTHER : ME);
      election.checkHost();
      await settle(6000);
      expect(election.isHost()).toBe(false);

      here = [ME];
      out = [HOST, OTHER];
      election.checkHost();
      await settle();
      expect(election.isHost()).toBe(true);
    });

    it('goes past whoever the server names next, when signed out or gone as well', async () => {
      server.elect = (users) => (users.includes(OTHER) ? OTHER : ME);
      here = [ME];
      out = [HOST, OTHER];
      election.checkHost();
      await settle();
      expect(election.isHost()).toBe(false);

      await settle(5000);
      expect(kicked).toContain(OTHER);
      expect(election.isHost()).toBe(true);
    });

    it('takes over for a guest that arrives later', async () => {
      election.watchForAbsentHost();
      await settle(5000);
      expect(election.isHost()).toBe(true);
    });

    it('says nothing more once the session is closed', async () => {
      server.elect = () => HOST;
      election.checkHost();
      await settle();
      election.stop();
      peers = 0;
      asked = 0;
      election.watchForAbsentHost();
      await settle(20_000);
      expect(asked).toBe(0);
    });
  });

  describe('back in a session it was hosting, and never left', () => {
    const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);
    beforeEach(() => {
      vi.useFakeTimers();
      election.start(GAME, ME, promoted);
      server.hostId = OTHER;
      server.users = [ME, OTHER];
      server.elect = (users) => [...users].sort()[0];
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it.each([
      ['signed out', [OTHER]],
      ['gone', []],
    ])('goes on hosting when whoever the server names is %s', async (_name, signedOut) => {
      out = signedOut;
      election.follow(OTHER, true);
      // Not for a moment without anybody to save.
      expect(election.isHost()).toBe(true);
      await settle();
      expect(kicked).toContain(OTHER);
      await settle(20_000);
      expect(election.isHost()).toBe(true);
    });

    it('steps down for a host that is there, or that the server names instead', async () => {
      here = [OTHER];
      election.follow(OTHER, true);
      expect(election.isHost()).toBe(false);

      election.start(GAME, ME, promoted);
      here = [HOST];
      server.hostId = OTHER;
      server.users = [ME, OTHER, HOST];
      server.elect = () => HOST;
      election.follow(OTHER, true);
      await settle();
      expect(election.isHost()).toBe(false);
    });

    it('steps down at once after being cut off, when it may just not see them yet', async () => {
      election.follow(OTHER);
      expect(election.isHost()).toBe(false);
      await settle();
      expect(kicked).toEqual([]);
    });
  });

  it('asks for its place again when the server has it out of the session', async () => {
    const unlisted = vi.fn();
    election.start(GAME, HOST, promoted, unlisted);
    server.users = [HOST, ME];
    server.elect = () => OTHER;
    await election.onPeersLeft([{ userId: HOST }]);
    expect(unlisted).not.toHaveBeenCalled();

    election.start(GAME, HOST, promoted, unlisted);
    server.hostId = HOST;
    server.users = [HOST];
    await election.onPeersLeft([{ userId: HOST }]);
    expect(unlisted).toHaveBeenCalledOnce();
  });

  it('spaces its tries out while nobody can be elected, and starts over once told again', async () => {
    vi.useFakeTimers();
    server.elect = () => HOST;
    election.start(GAME, HOST, promoted);
    election.watchForAbsentHost();
    const tries = async (ms: number): Promise<number> => {
      const before = kicked.length;
      await vi.advanceTimersByTimeAsync(ms);
      return kicked.length - before;
    };
    expect(await tries(5000)).toBe(1);
    expect(await tries(9000)).toBe(0);
    expect(await tries(1000)).toBe(1);
    expect(await tries(10 * 60_000)).toBeLessThan(13);

    election.follow(HOST);
    expect(await tries(5000)).toBe(1);
    vi.useRealTimers();
  });

  it.each([
    [
      'come back to a session whose host is gone',
      (guest: HostElectionService) => {
        guest.follow(HOST);
      },
    ],
    [
      'see its host signed out at once',
      (guest: HostElectionService) => {
        guest.checkHost();
      },
    ],
  ])('has one host when two guests %s', async (_name, act) => {
    vi.useFakeTimers();
    const guests = [ME, OTHER].map((id) => {
      const guest = Injector.create({
        providers: [
          HostElectionService,
          { provide: AuthStore, useValue: { userId: () => id } },
          {
            provide: SessionPresenceService,
            useValue: {
              peerCount: () => 3,
              isPresent: (user: string) => user !== HOST,
              isSignedOut: (user: string) => user === HOST,
            },
          },
        ],
      }).get(HostElectionService);
      guest.start(GAME, HOST, promoted);
      return guest;
    });

    for (const guest of guests) {
      act(guest);
    }
    await vi.advanceTimersByTimeAsync(20_000);

    expect(guests.map((guest) => guest.isHost())).toEqual([true, false]);
    expect(kicked).toContain(HOST);
    expect(kicked).not.toContain(OTHER);
    vi.useRealTimers();
  });

  it('says nothing in the name of somebody else who signed in since, and does again for its own', async () => {
    election.start(GAME, HOST, promoted);
    peers = 1;
    reader = OTHER;
    await election.onPeersLeft([{ userId: HOST, name: 'louis' }]);
    expect(asked).toBe(0);
    expect(election.isHost()).toBe(false);

    reader = ME;
    await election.onPeersLeft([{ userId: HOST, name: 'louis' }]);
    expect(kicked).toContain(HOST);
    expect(election.isHost()).toBe(true);
  });

  it('stops half-way when somebody else signs in while the server answers', async () => {
    election.start(GAME, ME, promoted);
    const server = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const answer = await server(input, init);
      reader = OTHER;
      return answer;
    };

    await election.onPeersLeft([{ userId: HOST, name: 'louis' }]);

    expect(asked).toBe(1);
    expect(kicked).toEqual([]);
  });

  it('takes over when the server names it later on, and only once', () => {
    election.start(GAME, HOST, promoted);

    election.follow(ME);
    election.follow(ME);

    expect(election.isHost()).toBe(true);
    expect(promoted).toHaveBeenCalledTimes(1);
  });

  it('stops hosting when the server names another account', () => {
    election.start(GAME, ME, promoted);

    election.follow(HOST);
    election.stop();

    expect(election.isHost()).toBe(false);
    expect(promoted).not.toHaveBeenCalled();
  });
});
