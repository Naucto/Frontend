import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { DialogService, ToastService } from '@naucto/ui';
import { firstValueFrom, type Observable, of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthStore } from '../../../core/auth/auth.store';
import { installMemoryStorage } from '../../../testing/memory-storage';
import { testProviders } from '../../../testing/providers';
import type { BlockedInsideAnswer, BlockedInsideData } from './blocked-inside.dialog';
import { BlockedInside } from './blocked-inside.service';
import type { SessionProject } from './session-save.service';

const ME = uuidOf(1);
const GAME = uuidOf(7);
const MOSS = { id: uuidOf(21), username: 'moss', nickname: 'Moss' };
const VEX = { id: uuidOf(22), username: 'vex', nickname: null };
const LONG = { id: uuidOf(23), username: 'max', nickname: 'Maximilienne' };

const project = (over: Partial<SessionProject> = {}): SessionProject =>
  ({
    id: GAME,
    name: 'Hypergrid',
    creator: { id: uuidOf(2), username: 'oda' },
    blockedMembers: [MOSS, VEX, LONG],
    ...over,
  }) as SessionProject;

const realFetch = globalThis.fetch;
const always = (): boolean => true;

describe('BlockedInside', () => {
  let asked: string[];
  /** Who the server says is in the session: a status in its place refuses to say. */
  let inside: string[] | number;
  let answer: BlockedInsideAnswer | undefined;
  const open = vi.fn<
    (
      component: unknown,
      options: { data: BlockedInsideData },
    ) => { closed: Observable<BlockedInsideAnswer | undefined> }
  >(() => ({ closed: of(answer) }));

  const service = (): BlockedInside => TestBed.inject(BlockedInside);
  const question = (): BlockedInsideData | undefined => open.mock.lastCall?.[1].data;

  beforeEach(() => {
    installMemoryStorage();
    asked = [];
    inside = [];
    answer = 'open';
    open.mockClear();
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = (input: RequestInfo | URL): Promise<Response> => {
      const request = new Request(input);
      asked.push(`${request.method} ${new URL(request.url).pathname}`);
      return Promise.resolve(
        typeof inside === 'number'
          ? new Response('{}', { status: inside })
          : new Response(JSON.stringify({ users: inside }), {
              status: 200,
              headers: { 'content-type': 'application/json' },
            }),
      );
    };
    TestBed.configureTestingModule({
      providers: [
        ...testProviders(),
        provideRouter([]),
        { provide: AuthStore, useValue: { userId: () => ME } },
        { provide: DialogService, useValue: { open } },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    globalThis.fetch = realFetch;
  });

  describe('before going in', () => {
    it.each([
      ['the viewer blocked nobody who works on it', []],
      ['the server does not know blocking', undefined],
    ])('asks the server nothing when %s', async (_case, blockedMembers) => {
      const mine = project({ blockedMembers });
      expect(await service().ask(mine, always)).toEqual({ project: mine, told: [] });
      expect(asked).toEqual([]);
      expect(open).not.toHaveBeenCalled();
    });

    it.each([
      ['others are inside', [uuidOf(30)]],
      ['nobody has it open', 404],
    ])('lets through in silence when %s', async (_case, users) => {
      inside = users;
      expect(await service().ask(project(), always)).toMatchObject({ told: [] });
      expect(asked).toEqual([`GET /work-sessions/info/${GAME}`]);
      expect(open).not.toHaveBeenCalled();
    });

    it.each([
      [[MOSS], 'Moss is in Hypergrid right now'],
      [[MOSS, VEX], 'Moss and vex are in Hypergrid right now'],
      [[MOSS, VEX, LONG], 'Moss, vex and Maximilienne are in Hypergrid right now'],
    ])('names those inside, and them alone (%#)', async (people, title) => {
      inside = [uuidOf(30), ...people.map(({ id }) => id)];
      expect(await service().ask(project(), always)).toEqual({
        project: null,
        told: people.map(({ id }) => id),
      });
      expect(question()).toEqual({ title, projectId: GAME, people, mine: false });
    });

    it('offers to remove them on the viewer’s own project', async () => {
      inside = [MOSS.id];
      await service().ask(project({ creator: { id: ME, username: 'nova' } }), always);
      expect(question()?.mine).toBe(true);
    });

    it.each([
      [undefined, 'back'],
      ['away', 'away'],
    ] as const)('stays out when the question is closed with %s', async (closed, result) => {
      inside = [MOSS.id];
      answer = closed;
      expect(await service().ask(project(), always)).toBe(result);
    });

    it.each([500, 403])(
      'asks about everybody they may be when the server says %i',
      async (code) => {
        inside = code;
        await service().ask(project({ blockedMembers: [MOSS] }), always);
        expect(question()).toMatchObject({
          title: 'Moss may be in Hypergrid right now',
          people: [MOSS],
        });
      },
    );

    it('asks nothing of somebody who went elsewhere meanwhile', async () => {
      inside = [MOSS.id];
      expect(await service().ask(project(), () => false)).toBe('away');
      expect(open).not.toHaveBeenCalled();
    });
  });

  describe('a visit', () => {
    const loadedBy = (type: string): void => {
      vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
        { type } as unknown as PerformanceEntry,
      ]);
    };

    it('goes on after a reload, with who was told', () => {
      loadedBy('reload');
      service().enter(GAME, [MOSS.id]);
      service().tell([VEX]);
      service().pause();
      expect(service().resume(GAME)).toEqual({ project: null, told: [MOSS.id, VEX.id] });
      expect(service().resume(uuidOf(8))).toBeNull();
    });

    it('is over once left, by another address, by a crash and after a while', () => {
      loadedBy('reload');
      const stay = (end: () => void): void => {
        service().enter(GAME, []);
        end();
      };
      stay(() => undefined);
      expect(service().resume(GAME)).toBeNull();

      stay(() => {
        service().pause();
        service().leave();
      });
      expect(service().resume(GAME)).toBeNull();

      stay(() => {
        service().pause();
      });
      const later = Date.now() + 61_000;
      const now = vi.spyOn(Date, 'now').mockReturnValue(later);
      expect(service().resume(GAME)).toBeNull();
      now.mockRestore();

      stay(() => {
        service().pause();
      });
      loadedBy('navigate');
      expect(service().resume(GAME)).toBeNull();
    });
  });

  it('forgets a visit it does not go on with, so that a reload on the question asks again', async () => {
    const loadedBy = vi.spyOn(performance, 'getEntriesByType');
    const by = (type: string): void => {
      loadedBy.mockReturnValue([{ type } as unknown as PerformanceEntry]);
    };
    by('back_forward');
    service().enter(GAME, []);
    service().pause();
    expect(service().resume(GAME)).toBeNull();
    by('reload');
    expect(service().resume(GAME)).toBeNull();

    // The page loaded again, its window too narrow at first, then asked.
    service().enter(GAME, []);
    service().pause();
    const reloadedPage = TestBed.runInInjectionContext(() => new BlockedInside());
    inside = [MOSS.id];
    answer = undefined;
    await reloadedPage.ask(project(), always);
    expect(reloadedPage.resume(GAME)).toBeNull();
  });

  it('goes on with the visit of the project it is asked from about another', async () => {
    service().enter(uuidOf(8), []);
    inside = [MOSS.id];
    answer = undefined;
    await service().ask(project(), always);
    service().tell([VEX]);
    expect(TestBed.inject(ToastService).toasts()).toHaveLength(1);
  });

  it('gives a pass once, and to the project it was for', () => {
    const pass = { project: null, told: [] };
    service().leavePass(GAME, pass);
    expect(service().takePass(uuidOf(8))).toBeNull();
    expect(service().takePass(GAME)).toBeNull();
    service().leavePass(GAME, pass);
    expect(service().takePass(GAME)).toMatchObject(pass);
    expect(service().takePass(GAME)).toBeNull();
  });

  it('tells of each person once, but those the question named, with a way out', async () => {
    await firstValueFrom(TestBed.inject(TranslocoService).selectTranslation());
    const toasts = TestBed.inject(ToastService);
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    service().tell([MOSS]);
    expect(toasts.toasts()).toEqual([]);

    service().enter(GAME, [MOSS.id]);
    service().tell([MOSS, VEX]);
    service().tell([VEX]);
    expect(toasts.toasts()).toEqual([
      expect.objectContaining({
        title: 'vex is here too',
        text: 'You blocked them. They see that you are here and what you work on.',
        tone: 'warning',
      }),
    ]);
    const [toast] = toasts.toasts();
    expect(toast?.action?.label).toBe('Leave');
    toast?.action?.run();
    expect(navigate).toHaveBeenCalledWith(['/games']);
    service().leave();
    expect(toasts.toasts()).toEqual([]);
  });

  it('tells nobody while the tab is not looked at, and has them told of once it is', () => {
    const toasts = TestBed.inject(ToastService);
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    service().enter(GAME, []);
    service().tell([MOSS]);
    expect(toasts.toasts()).toEqual([]);

    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    expect(service().watched()).toBe(true);
    service().tell([MOSS]);
    expect(toasts.toasts()).toHaveLength(1);
  });
});
