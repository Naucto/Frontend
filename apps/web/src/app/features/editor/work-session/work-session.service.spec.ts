import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { EditableGame, GAME_SCHEMA_VERSION } from '@naucto/engine';
import { ToastService } from '@naucto/ui';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import {
  applyAwarenessUpdate,
  Awareness,
  encodeAwarenessUpdate,
  removeAwarenessStates,
} from 'y-protocols/awareness';
import * as Y from 'yjs';

import { AuthStore } from '../../../core/auth/auth.store';
import { AppConfigService } from '../../../core/config/app-config';
import { CrashReporter } from '../../../core/reports/crash-reporter.service';
import { EditorModeService } from '../../../shared/editing/editor-mode.service';
import { PeopleReload } from '../../../shared/friends/people-reload.service';
import { EDITOR_MIN_WIDTH, EditorUiStore } from '../state/editor-ui.store';
import { BlockedInside, type Pass } from './blocked-inside.service';
import { HostElectionService } from './host-election.service';
import { SessionPresenceService } from './session-presence.service';
import { SessionSaveService } from './session-save.service';
import { WorkSessionService } from './work-session.service';

const realFetch = globalThis.fetch;
const ME = uuidOf(1);
const GAME = uuidOf(7);

type Route = (req: Request) => Response | Promise<Response>;

const json = (data: unknown, status = 200): Response =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const details = {
  id: GAME,
  name: 'Ferry',
  shortDesc: 'A ferry',
  longDesc: '',
  tags: [],
  creator: { id: ME },
  collaborators: [],
  blockedMembers: [],
};

function savedGame(code: string): Uint8Array {
  const doc = new Y.Doc();
  const game = new EditableGame(doc);
  game.seedDefaults();
  const entry = game.entryFile;
  if (!entry) {
    throw new Error('no entry file');
  }
  entry.text.delete(0, entry.text.length);
  entry.text.insert(0, code);
  doc.getText('projectName').insert(0, details.name);
  doc.getText('shortDescription').insert(0, details.shortDesc);
  doc.getText('projectTags').insert(0, '[]');
  return Y.encodeStateAsUpdate(doc);
}

describe('WorkSessionService', () => {
  let routes: Record<string, Route>;
  const calls: { key: string; req: Request }[] = [];
  const called = (key: string): Request[] =>
    calls.filter((call) => call.key === key).map((call) => call.req);
  const userId = signal<string | null>(ME);
  let staff: boolean;
  let suspended: boolean;
  const report = vi.fn();

  beforeEach(() => {
    calls.length = 0;
    userId.set(ME);
    staff = false;
    suspended = false;
    report.mockClear();
    sessionStorage.clear();
    routes = {
      [`POST /work-sessions/join/${GAME}`]: () =>
        json({
          hostId: ME,
          roomId: 'room',
          users: [ME],
          webrtcOffer: { signaling: [], peerOpts: {}, maxConns: 1 },
        }),
      [`POST /work-sessions/leave/${GAME}`]: () => json({}),
      [`GET /projects/${GAME}/content`]: () =>
        new Response(savedGame('print(1)') as BlobPart, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        }),
      [`GET /projects/${GAME}`]: () => json(details),
      [`PUT /projects/${GAME}`]: () => json(details),
      [`PATCH /projects/${GAME}/content`]: () => json({}),
    };
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const req = new Request(input, init);
      const key = `${req.method} ${new URL(req.url).pathname}`;
      calls.push({ key, req });
      const route = routes[key];
      return Promise.resolve(route ? route(req) : json({}, 404));
    };
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        EditorUiStore,
        EditorModeService,
        WorkSessionService,
        SessionSaveService,
        HostElectionService,
        SessionPresenceService,
        {
          provide: AuthStore,
          useValue: {
            userId,
            displayName: () => 'me',
            isStaff: () => staff,
            suspension: () =>
              suspended ? { since: '2026-11-01T00:00:00.000Z', until: null } : null,
          },
        },
        { provide: CrashReporter, useValue: { report } },
        { provide: AppConfigService, useValue: { reachable: (url: string) => url } },
        { provide: QueryClient, useValue: { invalidateQueries: () => Promise.resolve() } },
        { provide: TranslocoService, useValue: { translate: (key: string) => key } },
      ],
    });
  });

  afterEach(() => {
    TestBed.resetTestingModule();
    globalThis.fetch = realFetch;
  });

  describe('who gets what on the editor address', () => {
    const refuseTheProject = (): void => {
      routes[`GET /projects/${GAME}`] = () => json({ message: 'Forbidden' }, 403);
    };

    beforeEach(() => {
      routes[`GET /moderation/projects/${GAME}/preview`] = () =>
        json({ ...details, hasRelease: false });
      routes[`GET /moderation/projects/${GAME}/preview/content`] = () =>
        new Response(savedGame('print(2)') as BlobPart, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        });
    });

    it('gives a collaborator the live session, in a mode that writes', async () => {
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);

      expect(service.status()).toBe('ready');
      expect(service.preview()).toBeNull();
      expect(TestBed.inject(EditorModeService).canWrite()).toBe(true);
      expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(1);
    });

    it('gives a staff member who collaborates on the game the live session too', async () => {
      staff = true;
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);

      expect(service.preview()).toBeNull();
      expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(1);
      expect(called(`GET /moderation/projects/${GAME}/preview`)).toHaveLength(0);
    });

    it('gives a staff member who does not the last save to look at, with reads alone', async () => {
      staff = true;
      refuseTheProject();
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);

      expect(service.status()).toBe('ready');
      expect(service.preview()).toBe('staff');
      expect(TestBed.inject(EditorModeService).mode()).toBe('read-only');
      expect(service.game.entryFile?.text.toString()).toBe('print(2)');
      expect(calls.map((call) => call.key).sort()).toEqual([
        `GET /moderation/projects/${GAME}/preview`,
        `GET /moderation/projects/${GAME}/preview/content`,
        `GET /projects/${GAME}`,
      ]);
    });

    it('gives a suspended account its own game to look at, through the ordinary reads', async () => {
      suspended = true;
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);

      expect(service.status()).toBe('ready');
      expect(service.preview()).toBe('own');
      expect(TestBed.inject(EditorModeService).canWrite()).toBe(false);
      expect(service.game.entryFile?.text.toString()).toBe('print(1)');
      expect(calls.map((call) => call.key).sort()).toEqual([
        `GET /projects/${GAME}`,
        `GET /projects/${GAME}/content`,
      ]);
    });

    it('refuses anyone else, without joining or reading further', async () => {
      refuseTheProject();
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);

      expect(service.status()).toBe('error');
      expect(service.error()).toBe('Forbidden');
      expect(calls.map((call) => call.key)).toEqual([`GET /projects/${GAME}`]);
    });

    it('does not take a game that cannot be found for one a staff member may look at', async () => {
      staff = true;
      routes[`GET /projects/${GAME}`] = () => json({ message: 'Not found' }, 404);
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);

      expect(service.status()).toBe('error');
      expect(calls.map((call) => call.key)).toEqual([`GET /projects/${GAME}`]);
    });
  });

  describe('a game looked at', () => {
    const writes = (): string[] =>
      calls.map((call) => call.key).filter((key) => !key.startsWith('GET '));

    beforeEach(() => {
      suspended = true;
    });

    it('never counts whoever looks as someone working on the game', async () => {
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);

      expect(service.isCollaborator()).toBe(false);
      expect(service.playProjectId).toBeNull();
    });

    it('is seeded and migrated while it opens, and closed to edits once it is open', async () => {
      routes[`GET /projects/${GAME}/content`] = () => new Response(null, { status: 200 });
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);
      const before = Y.encodeStateAsUpdate(service.doc);

      expect(service.game.files).toHaveLength(1);
      expect(service.doc.getText('projectName').toString()).toBe(details.name);
      expect(service.game.addFile('helpers')).toBeNull();
      service.game.setPaletteColour(3, '#abcdef');
      service.game.sheets[0]?.setPixel(1, 1, 5);
      expect(Y.encodeStateAsUpdate(service.doc)).toEqual(before);
      expect(report).not.toHaveBeenCalled();
    });

    it('sends nothing for an edit, however long it sits, nor for a forced save', async () => {
      vi.useFakeTimers();
      try {
        const service = TestBed.inject(WorkSessionService);
        const saves = TestBed.inject(SessionSaveService);
        await service.open(GAME);
        calls.length = 0;

        service.game.setPaletteColour(3, '#abcdef');
        await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
        await saves.save({ force: true });
        await saves.saveCheckpoint('kept');

        expect(calls).toHaveLength(0);
        expect(saves.dirty()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it('sends nothing when it closes or the tab goes away', async () => {
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);
      calls.length = 0;

      service.onPageHide({ persisted: false } as PageTransitionEvent);
      await service.close();

      expect(writes()).toEqual([]);
      expect(calls).toHaveLength(0);
      expect(service.status()).toBe('closed');
    });

    it('reports a write that went round the gate, and still saves nothing', async () => {
      const service = TestBed.inject(WorkSessionService);
      const saves = TestBed.inject(SessionSaveService);
      await service.open(GAME);
      calls.length = 0;

      service.game.entryFile?.text.insert(0, '-- round the gate\n');

      expect(report).toHaveBeenCalledTimes(1);
      expect(report).toHaveBeenCalledWith('web', expect.any(Error));
      expect(saves.dirty()).toBe(false);
      expect(calls).toHaveLength(0);
    });
  });

  describe('a live session whose mode does not write', () => {
    it.each(['diff', 'read-only'] as const)('refuses an edit in %s', async (mode) => {
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);
      const before = Y.encodeStateAsUpdate(service.doc);

      TestBed.inject(EditorModeService).choose(mode);
      service.game.setPaletteColour(3, '#abcdef');
      expect(service.game.transact(() => undefined)).toBe(false);

      expect(Y.encodeStateAsUpdate(service.doc)).toEqual(before);
    });

    it('still takes what a collaborator writes, and reports none of it', async () => {
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);
      TestBed.inject(EditorModeService).choose('read-only');
      const peer = new Y.Doc();
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(service.doc));
      peer.getText('projectName').insert(0, 'The ');

      Y.applyUpdate(service.doc, Y.encodeStateAsUpdate(peer), 'a peer');

      expect(service.doc.getText('projectName').toString()).toBe('The Ferry');
      expect(report).not.toHaveBeenCalled();
    });

    it('writes again once the mode is given up, and reports nothing for a write it allows', async () => {
      const service = TestBed.inject(WorkSessionService);
      const mode = TestBed.inject(EditorModeService);
      await service.open(GAME);
      mode.choose('read-only');
      mode.choose('normal');

      service.game.setPaletteColour(3, '#abcdef');
      service.game.entryFile?.text.insert(0, '-- typed\n');

      expect(service.game.palette[3]).toBe('#abcdef');
      expect(report).not.toHaveBeenCalled();
    });
  });

  describe('a live session whose signaling comes back', () => {
    /** The signaling server's side of one connection, opened by the test. */
    class SignalingSocket {
      static readonly opened: SignalingSocket[] = [];
      static latest(): SignalingSocket {
        const latest = SignalingSocket.opened.at(-1);
        if (!latest) {
          throw new Error('no signaling connection was asked for');
        }
        return latest;
      }

      readonly sent: Record<string, unknown>[] = [];
      onopen: () => void = () => undefined;
      onclose: () => void = () => undefined;
      onmessage: (event: { data: string }) => void = () => undefined;

      constructor() {
        SignalingSocket.opened.push(this);
      }

      send(frame: string): void {
        this.sent.push(JSON.parse(frame) as Record<string, unknown>);
      }

      close(): void {
        this.onclose();
      }
    }

    const PEER = 4242;
    let rooms = 0;
    let room: string;
    let url: string;

    const placeIn = (roomId: string, hostId = ME): Response =>
      json({
        hostId,
        roomId,
        users: [ME],
        webrtcOffer: { signaling: [url], peerOpts: {}, maxConns: 1 },
      });

    const answerJoinWith = (route: Route): void => {
      routes[`POST /work-sessions/join/${GAME}`] = route;
    };

    /** Opens the session with a collaborator in the room, and its signaling up. */
    const openWithPeer = async (): Promise<WorkSessionService> => {
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);
      SignalingSocket.latest().onopen();
      await vi.waitFor(() => {
        expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(2);
      });
      const awareness = TestBed.inject(SessionPresenceService).awareness();
      if (!awareness) {
        throw new Error('the session is not connected');
      }
      const peer = new Awareness(Object.assign(new Y.Doc(), { clientID: PEER }));
      peer.setLocalState({ userId: uuidOf(2), name: 'louis' });
      applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [PEER]), 'a peer');
      peer.destroy();
      calls.length = 0;
      return service;
    };

    const reconnect = async (): Promise<void> => {
      const before = SignalingSocket.opened.length;
      SignalingSocket.latest().close();
      await vi.waitFor(() => {
        expect(SignalingSocket.opened.length).toBeGreaterThan(before);
      });
      SignalingSocket.latest().onopen();
    };

    beforeEach(() => {
      vi.stubGlobal('WebSocket', SignalingSocket);
      SignalingSocket.opened.length = 0;
      // y-webrtc keeps one connection per address and one room per name for the whole process.
      rooms += 1;
      room = `room-${String(rooms)}`;
      url = `ws://signaling-${String(rooms)}.test/`;
      answerJoinWith(() => placeIn(room));
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it.each([
      [403, 'No access to this project'],
      [404, 'Project not found'],
    ])(
      'ends when the join is refused by a %i, and keeps nothing to save',
      async (status, message) => {
        const service = await openWithPeer();
        const saves = TestBed.inject(SessionSaveService);
        service.game.entryFile?.text.insert(0, '-- unsaved\n');
        answerJoinWith(() => json({ message }, status));

        await reconnect();

        await vi.waitFor(() => {
          expect(service.status()).toBe('error');
        });
        expect(service.error()).toBe(message);
        expect(TestBed.inject(SessionPresenceService).awareness()).toBeNull();
        expect(saves.dirty()).toBe(false);
        await saves.save({ force: true });
        expect(called(`PATCH /projects/${GAME}/content`)).toHaveLength(0);
      },
    );

    it('goes on in the room the server moved it to, without whoever was in the old one', async () => {
      const service = await openWithPeer();
      const presence = TestBed.inject(SessionPresenceService);
      const awareness = presence.awareness();
      presence.setView({ tab: 'art' });
      expect(presence.collaborators()).toHaveLength(2);
      answerJoinWith(() => placeIn(`${room}-moved`));

      await reconnect();

      await vi.waitFor(() => {
        expect(SignalingSocket.latest().sent).toContainEqual({
          type: 'subscribe',
          topics: [`${room}-moved`],
        });
      });
      expect(service.status()).toBe('ready');
      expect(presence.awareness()).toBe(awareness);
      expect(presence.collaborators()).toEqual([
        expect.objectContaining({ userId: ME, isSelf: true, view: { tab: 'art' } }),
      ]);
      expect(calls.map((call) => call.key)).not.toContain(`POST /work-sessions/kick/${GAME}`);
    });

    it('leaves again when it was closed while asking, since the join may land last', async () => {
      const service = await openWithPeer();
      let release: () => void = () => undefined;
      answerJoinWith(
        () =>
          new Promise<Response>((resolve) => {
            release = () => {
              resolve(placeIn(room));
            };
          }),
      );
      await reconnect();
      await vi.waitFor(() => {
        expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(1);
      });

      await service.close();
      const left = called(`POST /work-sessions/leave/${GAME}`).length;
      release();

      await vi.waitFor(() => {
        expect(called(`POST /work-sessions/leave/${GAME}`)).toHaveLength(left + 1);
      });
    });

    it('stays where it is, and with whom, when the room has not changed', async () => {
      const service = await openWithPeer();

      await reconnect();

      await vi.waitFor(() => {
        expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(1);
      });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(service.status()).toBe('ready');
      expect(TestBed.inject(SessionPresenceService).collaborators()).toHaveLength(2);
    });

    it('takes over the hosting when the server names this account', async () => {
      answerJoinWith(() => placeIn(room, uuidOf(2)));
      await openWithPeer();
      const election = TestBed.inject(HostElectionService);
      expect(election.isHost()).toBe(false);
      answerJoinWith(() => placeIn(`${room}-moved`));

      await reconnect();

      await vi.waitFor(() => {
        expect(election.isHost()).toBe(true);
      });
    });

    it('asks again, and ends nothing, while the server cannot answer', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        const service = await openWithPeer();
        answerJoinWith(() => json({ message: 'Bad gateway' }, 502));
        SignalingSocket.latest().close();
        await vi.advanceTimersByTimeAsync(1);
        SignalingSocket.latest().onopen();
        await vi.advanceTimersByTimeAsync(1);
        expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(1);
        expect(service.status()).toBe('ready');

        await vi.advanceTimersByTimeAsync(5000);

        expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(2);
        expect(service.status()).toBe('ready');
      } finally {
        vi.useRealTimers();
      }
    });

    it.each([
      ['takes its place again for the person who comes back', ME, 1],
      ['asks for no place in the name of somebody else', uuidOf(2), 0],
    ])('once signed out, %s', async (_name, reader, asked) => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      try {
        await openWithPeer();
        answerJoinWith(() => json({ message: 'ended' }, 401));
        userId.set(null);
        SignalingSocket.latest().close();
        await vi.advanceTimersByTimeAsync(1);
        SignalingSocket.latest().onopen();
        await vi.advanceTimersByTimeAsync(1);
        expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(1);

        calls.length = 0;
        answerJoinWith(() => placeIn(room));
        userId.set(reader);
        await vi.advanceTimersByTimeAsync(20_000);

        expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(asked);
      } finally {
        vi.useRealTimers();
      }
    });

    it.each(['was never there', 'left meanwhile'])(
      'takes over from a host who %s once signed in again, and saves what waited',
      async (how) => {
        const HOST = uuidOf(2);
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        try {
          let hostId = how === 'was never there' ? uuidOf(3) : HOST;
          answerJoinWith(() => placeIn(room, hostId));
          routes[`POST /work-sessions/kick/${GAME}`] = () => {
            hostId = ME;
            return json({});
          };
          routes[`GET /work-sessions/info/${GAME}`] = () => json({ hostId, users: [ME, HOST] });
          const service = await openWithPeer();
          const election = TestBed.inject(HostElectionService);

          const live = { ...routes };
          for (const key of Object.keys(routes)) {
            routes[key] = () => json({ message: 'ended' }, 401);
          }
          userId.set(null);
          TestBed.tick();
          const awareness = TestBed.inject(SessionPresenceService).awareness();
          if (how === 'left meanwhile' && awareness) {
            removeAwarenessStates(awareness, [PEER], 'gone');
          }
          service.game.entryFile?.text.insert(0, '-- waiting\n');
          await vi.advanceTimersByTimeAsync(10_000);
          expect(election.isHost()).toBe(false);
          expect(called(`PATCH /projects/${GAME}/content`)).toHaveLength(0);

          Object.assign(routes, live);
          userId.set(ME);
          TestBed.tick();
          await vi.advanceTimersByTimeAsync(6000);

          expect(election.isHost()).toBe(true);
          expect(called(`PATCH /projects/${GAME}/content`)).toHaveLength(1);
          expect(TestBed.inject(SessionSaveService).dirty()).toBe(false);
        } finally {
          vi.useRealTimers();
        }
      },
    );

    describe('one of the two signed out', () => {
      const HOST = uuidOf(2);
      const PATCH = `PATCH /projects/${GAME}/content`;
      /** The peer says so, as any change of its state reaches this client. */
      const peerSays = (state: object): void => {
        const awareness = TestBed.inject(SessionPresenceService).awareness()!;
        const peer = new Awareness(Object.assign(new Y.Doc(), { clientID: PEER }));
        peer.meta.set(PEER, { clock: (awareness.meta.get(PEER)?.clock ?? 0) + 1, lastUpdated: 0 });
        peer.setLocalState({ userId: HOST, name: 'louis', ...state });
        applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [PEER]), 'a peer');
        peer.destroy();
      };

      it('takes over from a host that says it is, and stores what nobody could', async () => {
        let hostId = HOST;
        answerJoinWith(() => placeIn(room, hostId));
        routes[`POST /work-sessions/kick/${GAME}`] = () => {
          hostId = ME;
          return json({});
        };
        routes[`GET /work-sessions/info/${GAME}`] = () => json({ hostId, users: [ME] });
        const service = await openWithPeer();
        service.game.entryFile?.text.insert(0, '-- nobody saved this\n');
        expect(called(PATCH)).toHaveLength(0);

        peerSays({ signedOut: true });
        await vi.waitFor(() => {
          expect(called(PATCH)).toHaveLength(1);
        });
        expect(TestBed.inject(HostElectionService).isHost()).toBe(true);
        await vi.waitFor(() => {
          expect(TestBed.inject(SessionSaveService).dirty()).toBe(false);
        });
        // Still in the room, and still heard.
        expect(TestBed.inject(SessionPresenceService).collaborators()).toHaveLength(2);
      });

      it('says so of itself while it is, stays in the room, and takes it back once in again', async () => {
        const service = await openWithPeer();
        const presence = TestBed.inject(SessionPresenceService);
        const mine = (): object | null => presence.awareness()!.getLocalState();
        userId.set(null);
        TestBed.tick();
        expect(mine()).toMatchObject({ userId: ME, signedOut: true });
        expect(presence.collaborators()).toHaveLength(2);
        expect(service.status()).toBe('ready');

        answerJoinWith(() => placeIn(room, HOST));
        userId.set(ME);
        TestBed.tick();
        expect(mine()).not.toMatchObject({ signedOut: true });
        await vi.waitFor(() => {
          expect(TestBed.inject(HostElectionService).isHost()).toBe(false);
        });
      });

      describe('its save overtaken while it handed the hosting over', () => {
        let land: () => void;
        const handOver = async (): Promise<WorkSessionService> => {
          const service = await openWithPeer();
          routes[PATCH] = () =>
            new Promise((resolve) => {
              land = () => {
                resolve(json({}));
              };
            });
          service.game.entryFile?.text.insert(0, '-- mine\n');
          void TestBed.inject(SessionSaveService).save();
          await vi.waitFor(() => {
            expect(called(PATCH)).toHaveLength(1);
          });
          TestBed.inject(HostElectionService).follow(HOST);
          return service;
        };
        const heard = (service: WorkSessionService): void => {
          const theirs = new Y.Doc();
          Y.applyUpdate(theirs, Y.encodeStateAsUpdate(service.doc));
          new EditableGame(theirs).entryFile?.text.insert(0, '-- theirs\n');
          Y.applyUpdate(service.doc, Y.encodeStateAsUpdate(theirs), 'a peer');
        };

        it.each(['by itself after a pause', 'as the page closes'])(
          'saves once more %s, and no more after that',
          async (when) => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
            try {
              const service = await handOver();
              const saves = TestBed.inject(SessionSaveService);
              heard(service);
              land();
              await vi.advanceTimersByTimeAsync(1);
              expect(saves.mustSave()).toBe(true);
              routes[PATCH] = () => json({});
              if (when === 'as the page closes') {
                service.onPageHide(new Event('pagehide') as PageTransitionEvent);
                await vi.advanceTimersByTimeAsync(1);
                expect(called(PATCH)).toHaveLength(2);
              }
              await vi.advanceTimersByTimeAsync(3001);
              expect(called(PATCH)).toHaveLength(2);
              expect(saves.mustSave()).toBe(false);

              // The host's from here on.
              heard(service);
              await vi.advanceTimersByTimeAsync(20_000);
              expect(called(PATCH)).toHaveLength(2);
            } finally {
              vi.useRealTimers();
            }
          },
        );

        it('asks before the page closes on it', async () => {
          const service = await handOver();
          const asks = (): boolean => {
            const event = new Event('beforeunload', { cancelable: true });
            service.onBeforeUnload(event);
            return event.defaultPrevented;
          };
          expect(asks()).toBe(false);
          heard(service);
          expect(asks()).toBe(true);
        });

        it('saves once more as the editor is left', async () => {
          const service = await handOver();
          heard(service);
          land();
          await vi.waitFor(() => {
            expect(TestBed.inject(SessionSaveService).saving()).toBe(false);
          });
          routes[PATCH] = () => json({});
          await service.close();
          expect(called(PATCH)).toHaveLength(2);
        });

        it('still owes it when refused, tries again at the next change, and does not insist', async () => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
          try {
            const service = await handOver();
            const saves = TestBed.inject(SessionSaveService);
            heard(service);
            land();
            await vi.advanceTimersByTimeAsync(1);
            routes[PATCH] = () => json({ message: 'Bad gateway' }, 502);
            await vi.advanceTimersByTimeAsync(60_000);
            expect(called(PATCH)).toHaveLength(2);
            expect(saves.mustSave()).toBe(true);

            routes[PATCH] = () => json({});
            heard(service);
            await vi.advanceTimersByTimeAsync(3001);
            expect(called(PATCH)).toHaveLength(3);
            expect(saves.mustSave()).toBe(false);
          } finally {
            vi.useRealTimers();
          }
        });

        it('leaves it, and asks nothing, once the host is out of sight', async () => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
          try {
            const service = await handOver();
            const awareness = TestBed.inject(SessionPresenceService).awareness()!;
            heard(service);
            land();
            removeAwarenessStates(awareness, [PEER], 'gone');
            await vi.advanceTimersByTimeAsync(4000);
            const event = new Event('beforeunload', { cancelable: true });
            service.onBeforeUnload(event);
            service.onPageHide(new Event('pagehide') as PageTransitionEvent);
            await service.close();

            expect(event.defaultPrevented).toBe(false);
            expect(called(PATCH)).toHaveLength(1);
          } finally {
            vi.useRealTimers();
          }
        });

        it('sends it once the host is seen again, though signed out', async () => {
          vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
          try {
            const service = await handOver();
            const awareness = TestBed.inject(SessionPresenceService).awareness()!;
            heard(service);
            land();
            removeAwarenessStates(awareness, [PEER], 'gone');
            await vi.advanceTimersByTimeAsync(4000);
            expect(called(PATCH)).toHaveLength(1);

            routes[PATCH] = () => json({});
            peerSays({ signedOut: true });
            heard(service);
            await vi.advanceTimersByTimeAsync(3001);
            expect(called(PATCH)).toHaveLength(2);
          } finally {
            vi.useRealTimers();
          }
        });

        it('leaves it there when nothing overtook it', async () => {
          const service = await handOver();
          land();
          await vi.waitFor(() => {
            expect(TestBed.inject(SessionSaveService).saving()).toBe(false);
          });
          heard(service);
          expect(TestBed.inject(SessionSaveService).mustSave()).toBe(false);
        });
      });

      it('still says so when it is somebody else who signs in', async () => {
        await openWithPeer();
        userId.set(null);
        TestBed.tick();
        userId.set(uuidOf(9));
        TestBed.tick();
        const awareness = TestBed.inject(SessionPresenceService).awareness()!;
        expect(awareness.getLocalState()).toMatchObject({ signedOut: true });
      });

      it.each([
        ['has what a peer had not stored to save', 'theirs'],
        ['has nothing to save when the peer had no more than the server', 'nothing'],
        ['has nothing to save of what opening the game writes itself', 'its own'],
      ])('as a guest that arrives, %s', async (_name, more) => {
        answerJoinWith(() => placeIn(room, HOST));
        const service = TestBed.inject(WorkSessionService);
        const seed = service.game.seedDefaults.bind(service.game);
        // The room answers while the session opens.
        vi.spyOn(service.game, 'seedDefaults').mockImplementationOnce(() => {
          const theirs = new Y.Doc();
          Y.applyUpdate(theirs, Y.encodeStateAsUpdate(service.doc));
          if (more === 'its own') {
            service.doc.getMap('game.meta').set('seeded', true);
          }
          if (more === 'theirs') {
            new EditableGame(theirs).entryFile?.text.insert(0, '-- theirs\n');
          }
          Y.applyUpdate(service.doc, Y.encodeStateAsUpdate(theirs), 'a peer');
          seed();
        });
        await service.open(GAME);

        expect(service.status()).toBe('ready');
        expect(TestBed.inject(SessionSaveService).dirty()).toBe(more === 'theirs');
      });
    });

    // `patches/y-webrtc`: two peers entering one room at once must not both offer.
    it('leaves the offer to a peer whose id sorts after its own', async () => {
      await openWithPeer();
      const socket = SignalingSocket.latest();

      socket.onmessage({
        data: JSON.stringify({
          type: 'publish',
          topic: room,
          data: { type: 'announce', from: 'z' },
        }),
      });

      expect(socket.sent.at(-1)).toMatchObject({
        type: 'publish',
        topic: room,
        data: { type: 'announce', to: 'z' },
      });
    });
  });

  describe('with somebody the account blocked on the project', () => {
    const MOSS = { id: uuidOf(21), username: 'moss', nickname: 'Moss' };
    const JOIN = `POST /work-sessions/join/${GAME}`;
    const LEAVE = `POST /work-sessions/leave/${GAME}`;
    let answer: (answer: Pass | 'back' | 'away') => void;
    let asked: string[][];

    beforeEach(() => {
      asked = [];
      routes[`GET /projects/${GAME}`] = () => json({ ...details, blockedMembers: [MOSS] });
      vi.spyOn(TestBed.inject(BlockedInside), 'ask').mockImplementation((project) => {
        asked.push((project.blockedMembers ?? []).map(({ id }) => id));
        return new Promise((resolve) => {
          answer = resolve;
        });
      });
    });

    const untilAsked = (times = 1): Promise<void> =>
      vi.waitFor(() => {
        expect(asked).toHaveLength(times);
      });

    it('joins nothing until it was told to go in', async () => {
      const service = TestBed.inject(WorkSessionService);
      const opening = service.open(GAME);
      await untilAsked();
      expect(calls.map((call) => call.key)).toEqual([`GET /projects/${GAME}`]);
      expect(TestBed.inject(SessionPresenceService).awareness()).toBeNull();

      answer({ project: null, told: [MOSS.id] });
      await opening;
      expect(asked).toEqual([[MOSS.id]]);
      expect(called(JOIN)).toHaveLength(1);
      expect(service.status()).toBe('ready');
    });

    it('goes to the projects, leaving a session it never joined alone, when told not to', async () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const service = TestBed.inject(WorkSessionService);
      const opening = service.open(GAME);
      await untilAsked();
      answer('back');
      await opening;
      expect(navigate).toHaveBeenCalledExactlyOnceWith(['/games'], { replaceUrl: true });

      await service.close();
      expect(called(JOIN)).toHaveLength(0);
      expect(called(LEAVE)).toHaveLength(0);
    });

    it('goes nowhere by itself when a profile is on its way', async () => {
      const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
      const service = TestBed.inject(WorkSessionService);
      const opening = service.open(GAME);
      await untilAsked();
      answer('away');
      await opening;
      expect(navigate).not.toHaveBeenCalled();
      expect(called(JOIN)).toHaveLength(0);
    });

    it('goes straight in with the pass its navigation was given, on the project read for it', async () => {
      TestBed.inject(BlockedInside).leavePass(GAME, {
        project: { ...details, name: 'Read on the way' } as never,
        told: [],
      });
      const service = TestBed.inject(WorkSessionService);
      await service.open(GAME);
      expect(asked).toEqual([]);
      expect(service.project()?.name).toBe('Read on the way');
      expect(called(`GET /projects/${GAME}`)).toHaveLength(0);
      expect(called(JOIN)).toHaveLength(1);
    });

    it('joins nothing while the window is too narrow, pass or not, and asks once it is not', async () => {
      const inside = TestBed.inject(BlockedInside);
      const ui = TestBed.inject(EditorUiStore);
      inside.leavePass(GAME, { project: null, told: [] });
      ui.setViewportWidth(EDITOR_MIN_WIDTH - 1);
      const service = TestBed.inject(WorkSessionService);
      const opening = service.open(GAME);
      await vi.waitFor(() => {
        expect(service.project()?.name).toBe('Ferry');
      });
      TestBed.tick();
      await new Promise((resolve) => setTimeout(resolve));
      expect(calls.map((call) => call.key)).toEqual([`GET /projects/${GAME}`]);
      expect(asked).toEqual([]);

      ui.setViewportWidth(EDITOR_MIN_WIDTH);
      TestBed.tick();
      await untilAsked();
      expect(called(JOIN)).toHaveLength(0);
      answer({ project: null, told: [MOSS.id] });
      await opening;
      expect(called(JOIN)).toHaveLength(1);
    });

    it('forgets the wait for a wider window when it closes', async () => {
      TestBed.inject(EditorUiStore).setViewportWidth(EDITOR_MIN_WIDTH - 1);
      const service = TestBed.inject(WorkSessionService);
      void service.open(GAME);
      await vi.waitFor(() => {
        expect(service.project()?.name).toBe('Ferry');
      });
      await service.close();
      expect(service.status()).toBe('closed');
      expect(called(LEAVE)).toHaveLength(0);
    });

    it('says once that they came in after it, whoever else does and however often they return', async () => {
      const toasts = TestBed.inject(ToastService);
      const service = TestBed.inject(WorkSessionService);
      TestBed.inject(BlockedInside).leavePass(GAME, { project: null, told: [] });
      await service.open(GAME);
      const awareness = TestBed.inject(SessionPresenceService).awareness();
      if (!awareness) {
        throw new Error('the session is not connected');
      }
      const enter = (userId: string, clientID: number): Awareness => {
        const peer = new Awareness(Object.assign(new Y.Doc(), { clientID }));
        peer.setLocalState({ userId, name: 'peer' });
        applyAwarenessUpdate(awareness, encodeAwarenessUpdate(peer, [clientID]), 'a peer');
        TestBed.tick();
        return peer;
      };
      enter(uuidOf(2), 11).destroy();
      expect(toasts.toasts()).toEqual([]);

      const moss = enter(MOSS.id, 12);
      expect(toasts.toasts().map(({ title, tone }) => [title, tone])).toEqual([
        ['editor.blockedInside.hereTooTitle', 'warning'],
      ]);
      moss.setLocalState(null);
      applyAwarenessUpdate(awareness, encodeAwarenessUpdate(moss, [12]), 'a peer');
      moss.destroy();
      enter(MOSS.id, 13).destroy();
      expect(toasts.toasts()).toHaveLength(1);

      await service.close();
      expect(toasts.toasts()).toEqual([]);
    });
  });

  it('reads the project again once somebody was blocked in another tab, and stays open', async () => {
    const runs = signal(0);
    TestBed.overrideProvider(PeopleReload, { useValue: { runs } });
    const service = TestBed.inject(WorkSessionService);
    await service.open(GAME);
    TestBed.tick();
    expect(called(`GET /projects/${GAME}`)).toHaveLength(1);
    routes[`GET /projects/${GAME}`] = () => json({ ...details, name: 'Renamed' });

    runs.set(1);
    TestBed.tick();
    await vi.waitFor(() => {
      expect(service.project()?.name).toBe('Renamed');
    });

    routes[`GET /projects/${GAME}`] = () => json({ message: 'boom' }, 403);
    runs.set(2);
    TestBed.tick();
    await vi.waitFor(() => {
      expect(called(`GET /projects/${GAME}`)).toHaveLength(3);
    });
    await new Promise((resolve) => setTimeout(resolve));
    expect(service.status()).toBe('ready');
    expect(service.project()?.name).toBe('Renamed');
  });

  it('refuses to open, and saves nothing, when the content cannot be fetched', async () => {
    routes[`GET /projects/${GAME}/content`] = () => json({ message: 'boom' }, 500);
    const service = TestBed.inject(WorkSessionService);
    await service.open(GAME);
    expect(service.status()).toBe('error');
    expect(called(`PATCH /projects/${GAME}/content`)).toHaveLength(0);
  });

  it('uploads the document while the name is empty, without sending the empty name', async () => {
    routes[`PUT /projects/${GAME}`] = () => json({ message: ['name should not be empty'] }, 400);
    const service = TestBed.inject(WorkSessionService);
    await service.open(GAME);
    calls.length = 0;
    const name = service.doc.getText('projectName');
    name.delete(0, name.length);
    await TestBed.inject(SessionSaveService).save();
    expect(called(`PATCH /projects/${GAME}/content`)).toHaveLength(1);
    expect(called(`PUT /projects/${GAME}`)).toHaveLength(0);
  });

  it('keeps an edit made during a save marked dirty', async () => {
    const service = TestBed.inject(WorkSessionService);
    const saves = TestBed.inject(SessionSaveService);
    await service.open(GAME);
    let land: () => void = () => undefined;
    routes[`PATCH /projects/${GAME}/content`] = () =>
      new Promise<Response>((resolve) => {
        land = () => {
          resolve(json({}));
        };
      });
    service.game.entryFile?.text.insert(0, '-- a\n');
    const saving = saves.save();
    await new Promise((resolve) => setTimeout(resolve, 0));
    service.game.entryFile?.text.insert(0, '-- b\n');
    land();
    await saving;
    expect(saves.dirty()).toBe(true);
  });

  describe('while a save is on its way', () => {
    const SAVE = `PATCH /projects/${GAME}/content`;
    const settle = (): Promise<unknown> => vi.advanceTimersByTimeAsync(0);
    /** One per save sent, in order: answers it. */
    let answers: ((response: Response) => void)[];
    let service: WorkSessionService;
    let saves: SessionSaveService;
    let snapshots: MockInstance<() => Blob>;

    const edit = (line: string): void => {
      service.game.entryFile?.text.insert(0, `-- ${line}\n`);
    };
    const codeSent = async (index: number): Promise<string> => {
      const blob = snapshots.mock.results[index]?.value as Blob;
      const doc = new Y.Doc();
      Y.applyUpdate(doc, new Uint8Array(await blob.arrayBuffer()));
      return new EditableGame(doc).entryFile?.text.toString() ?? '';
    };

    beforeEach(async () => {
      service = TestBed.inject(WorkSessionService);
      saves = TestBed.inject(SessionSaveService);
      await service.open(GAME);
      snapshots = vi.spyOn(service, 'snapshot');
      vi.useFakeTimers();
      calls.length = 0;
      answers = [];
      routes[SAVE] = () =>
        new Promise<Response>((resolve) => {
          answers.push(resolve);
        });
      edit('first');
      await vi.advanceTimersByTimeAsync(3000);
      expect(called(SAVE)).toHaveLength(1);
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('sends no other from the timers, then one with everything written meanwhile', async () => {
      for (const line of ['second', 'third', 'fourth']) {
        edit(line);
        await vi.advanceTimersByTimeAsync(4000);
      }
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000);
      expect(called(SAVE)).toHaveLength(1);

      answers[0]?.(json({}));
      await vi.advanceTimersByTimeAsync(3000);
      expect(called(SAVE)).toHaveLength(2);
      answers[1]?.(json({}));
      await settle();

      expect(saves.dirty()).toBe(false);
      vi.useRealTimers();
      expect(await codeSent(1)).toContain('-- fourth\n-- third\n-- second\n-- first');
    });

    it('sends what was written meanwhile when it fails', async () => {
      edit('second');
      await vi.advanceTimersByTimeAsync(4000);
      answers[0]?.(json({ message: 'cut' }, 502));
      await settle();
      expect(saves.saveFailed()).toBe(true);

      await vi.advanceTimersByTimeAsync(3000);
      expect(called(SAVE)).toHaveLength(2);
      answers[1]?.(json({}));
      await settle();
      expect(saves.saveFailed()).toBe(false);
      expect(saves.dirty()).toBe(false);
    });

    it.each([200, 502])(
      'makes a click wait its turn, and send its state after a %i',
      async (status) => {
        edit('second');
        const clicked = saves.save({ force: true });
        await settle();
        expect(called(SAVE)).toHaveLength(1);

        answers[0]?.(json({}, status));
        await settle();
        expect(called(SAVE)).toHaveLength(2);
        answers[1]?.(json({}));
        await clicked;
        expect(saves.dirty()).toBe(false);
        vi.useRealTimers();
        expect(await codeSent(1)).toContain('-- second');
      },
    );

    it('spares a click the second upload when the first carried everything', async () => {
      const clicked = saves.save({ force: true });
      answers[0]?.(json({}));
      await clicked;
      expect(called(SAVE)).toHaveLength(1);
    });

    it('makes a click send again what failed with nothing written since the game opened', async () => {
      saves.dirty.set(false);
      const clicked = saves.save({ force: true });
      answers[0]?.(json({ message: 'cut' }, 502));
      await settle();
      expect(called(SAVE)).toHaveLength(2);
      answers[1]?.(json({}));
      await clicked;
      expect(saves.saveFailed()).toBe(false);
    });

    it('gives up on one that is never answered, and sends the next', async () => {
      const limit = new AbortController();
      vi.spyOn(AbortSignal, 'timeout').mockReturnValueOnce(limit.signal);
      routes[SAVE] = (req) =>
        new Promise<Response>((resolve, reject) => {
          answers.push(resolve);
          req.signal.addEventListener('abort', () => {
            reject(new DOMException('timed out', 'TimeoutError'));
          });
        });
      answers[0]?.(json({}));
      edit('second');
      await vi.advanceTimersByTimeAsync(3000);
      expect(called(SAVE)).toHaveLength(2);
      edit('third');
      await vi.advanceTimersByTimeAsync(4000);
      expect(called(SAVE)).toHaveLength(2);

      limit.abort();
      await settle();
      expect(saves.saveFailed()).toBe(true);
      await vi.advanceTimersByTimeAsync(3000);
      expect(called(SAVE)).toHaveLength(3);
      answers[2]?.(json({}));
      await settle();
      expect(saves.dirty()).toBe(false);
    });

    it('sends two clicks one after the other', async () => {
      edit('second');
      const clicks = [saves.save({ force: true }), saves.save({ force: true })];
      answers[0]?.(json({}));
      await settle();
      expect(called(SAVE)).toHaveLength(2);
      answers[1]?.(json({}));
      await Promise.all(clicks);
      expect(called(SAVE)).toHaveLength(2);
    });

    it('does not hold back the save of a page going away', async () => {
      edit('second');
      service.onPageHide(new PageTransitionEvent('pagehide'));
      await settle();
      expect(called(SAVE)).toHaveLength(2);
    });

    it('writes the last edit out before the session closes', async () => {
      edit('second');
      const closing = service.close();
      await settle();
      expect(called(SAVE)).toHaveLength(1);
      answers[0]?.(json({}));
      await settle();
      expect(called(SAVE)).toHaveLength(2);
      expect(service.status()).not.toBe('closed');
      answers[1]?.(json({}));
      await closing;
      expect(service.status()).toBe('closed');
    });
  });

  it('goes no further into a game that was opening once somebody else is signed in', async () => {
    const content = routes[`GET /projects/${GAME}/content`]!;
    routes[`GET /projects/${GAME}/content`] = (req) => {
      userId.set(uuidOf(2));
      return content(req);
    };
    const service = TestBed.inject(WorkSessionService);
    await service.open(GAME);

    expect(service.status()).toBe('loading');
    expect(TestBed.inject(SessionPresenceService).awareness()).toBeNull();
    await service.close();
    expect(called(`PATCH /projects/${GAME}/content`)).toHaveLength(0);
    expect(called(`POST /work-sessions/leave/${GAME}`)).toHaveLength(0);
  });

  it('builds nothing once closed while the join is in flight', async () => {
    const join = routes[`POST /work-sessions/join/${GAME}`];
    let release: () => void = () => undefined;
    routes[`POST /work-sessions/join/${GAME}`] = (req) =>
      new Promise<Response>((resolve) => {
        release = () => {
          resolve(join?.(req) as Response);
        };
      });
    const service = TestBed.inject(WorkSessionService);
    const presence = TestBed.inject(SessionPresenceService);
    const opening = service.open(GAME);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const closing = service.close();
    release();
    await Promise.all([opening, closing]);
    expect(presence.awareness()).toBeNull();
    expect(service.status()).toBe('closed');
    expect(called(`GET /projects/${GAME}/content`)).toHaveLength(0);
  });

  it('releases the room before the leave call returns, so the next shell can join it', async () => {
    // Every leave is held and let go, not only the last asked for: a session an earlier test
    // left closing may send its own at any point while this one waits.
    const held: (() => void)[] = [];
    let released = false;
    routes[`POST /work-sessions/leave/${GAME}`] = () =>
      new Promise<Response>((resolve) => {
        const answer = (): void => {
          resolve(json({}));
        };
        if (released) {
          answer();
        } else {
          held.push(answer);
        }
      });
    const service = TestBed.inject(WorkSessionService);
    const presence = TestBed.inject(SessionPresenceService);
    await service.open(GAME);
    expect(presence.awareness()).not.toBeNull();
    const closing = service.close();
    expect(presence.awareness()).toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 0));
    released = true;
    for (const answer of held) {
      answer();
    }
    await closing;
  });

  it('lets a guest waiting for the host to upgrade the game go when the session closes', async () => {
    routes[`POST /work-sessions/join/${GAME}`] = () =>
      json({
        hostId: uuidOf(2),
        roomId: 'room',
        users: [uuidOf(2), ME],
        webrtcOffer: { signaling: [], peerOpts: {}, maxConns: 1 },
      });
    const behind = new Y.Doc();
    Y.applyUpdate(behind, savedGame('print(1)'));
    behind.getMap('game.meta').set('schemaVersion', GAME_SCHEMA_VERSION - 1);
    routes[`GET /projects/${GAME}/content`] = () =>
      new Response(Y.encodeStateAsUpdate(behind) as BlobPart, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream' },
      });
    const service = TestBed.inject(WorkSessionService);
    const opening = service.open(GAME);
    await vi.waitFor(() => {
      expect(service.status()).toBe('upgrading');
    });
    await Promise.all([opening, service.close()]);
    expect(service.status()).toBe('closed');
  });

  it('saves a tutorial’s seed from a window too narrow, and still joins nothing', async () => {
    sessionStorage.setItem(
      `naucto.seed.${GAME}`,
      JSON.stringify({ name: 'Tutorial', code: 'print("tutorial")', assets: null }),
    );
    routes[`GET /projects/${GAME}/content`] = () => new Response(null, { status: 200 });
    TestBed.inject(EditorUiStore).setViewportWidth(EDITOR_MIN_WIDTH - 1);
    const service = TestBed.inject(WorkSessionService);
    void service.open(GAME);
    await vi.waitFor(() => {
      expect(called(`PATCH /projects/${GAME}/content`)).toHaveLength(1);
    });
    expect(service.game.entryFile?.text.toString()).toBe('print("tutorial")');
    expect(sessionStorage.getItem(`naucto.seed.${GAME}`)).toBeNull();
    expect(called(`POST /work-sessions/join/${GAME}`)).toHaveLength(0);
  });

  it('leaves a saved game alone when a tutorial seed is waiting', async () => {
    sessionStorage.setItem(
      `naucto.seed.${GAME}`,
      JSON.stringify({ name: 'Tutorial', code: 'print("tutorial")', assets: null }),
    );
    const service = TestBed.inject(WorkSessionService);
    await service.open(GAME);
    expect(service.game.entryFile?.text.toString()).toBe('print(1)');
    expect(sessionStorage.getItem(`naucto.seed.${GAME}`)).toBeNull();
  });
});
