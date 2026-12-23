import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthStore } from '../../../core/auth/auth.store';
import { EDITOR_MIN_WIDTH } from '../state/editor-ui.store';
import { blockedInsideGuard } from './blocked-inside.guard';
import { BlockedInside, type Pass } from './blocked-inside.service';

@Component({ template: '' })
class PageComponent {}

const GAME = uuidOf(7);
const EDITOR = `/edit/${GAME}`;
const realFetch = globalThis.fetch;

describe('blockedInsideGuard', () => {
  let status: number;
  let suspended: boolean;
  let reads: number;
  const ask = vi.fn<BlockedInside['ask']>();
  const resume = vi.fn<BlockedInside['resume']>();
  const leavePass = vi.fn<BlockedInside['leavePass']>();
  const pass: Pass = { project: null, told: [] };
  const go = (url: string): Promise<boolean> => TestBed.inject(Router).navigateByUrl(url);

  beforeEach(() => {
    status = 200;
    suspended = false;
    reads = 0;
    ask.mockReset().mockResolvedValue(pass);
    resume.mockReset().mockReturnValue(null);
    leavePass.mockReset();
    vi.stubGlobal('innerWidth', EDITOR_MIN_WIDTH);
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = (): Promise<Response> => {
      reads += 1;
      return Promise.resolve(
        new Response(JSON.stringify({ id: GAME }), {
          status,
          headers: { 'content-type': 'application/json' },
        }),
      );
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'edit/:id', canActivate: [blockedInsideGuard], component: PageComponent },
          { path: '**', component: PageComponent },
        ]),
        { provide: AuthStore, useValue: { suspension: () => suspended || null } },
        { provide: BlockedInside, useValue: { ask, resume, leavePass } },
      ],
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    globalThis.fetch = realFetch;
  });

  it('asks over the page it comes from, and hands the answer to the editor', async () => {
    await go('/games');
    expect(await go(EDITOR)).toBe(true);
    expect(ask).toHaveBeenCalledTimes(1);
    expect(leavePass.mock.calls).toEqual([
      [GAME, null],
      [GAME, pass],
    ]);
    expect(resume).not.toHaveBeenCalled();
  });

  it.each(['back', 'away'] as const)('stays where it was on %s', async (answer) => {
    ask.mockResolvedValue(answer);
    await go('/games');
    expect(await go(EDITOR)).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/games');
    expect(leavePass).toHaveBeenLastCalledWith(GAME, null);
  });

  it('leaves the question to the editor at its own address, with the visit a reload goes on with', async () => {
    resume.mockReturnValue(pass);
    expect(await go(EDITOR)).toBe(true);
    expect(leavePass.mock.calls).toEqual([[GAME, pass]]);
    expect(reads).toBe(0);
  });

  it.each([
    ['signing in', '/sign-in?next=x', (): void => undefined],
    ['a provider', '/oauth/callback', (): void => undefined],
    ['a window too narrow', '/games', () => vi.stubGlobal('innerWidth', EDITOR_MIN_WIDTH - 1)],
    [
      'a suspended account',
      '/games',
      (): void => {
        suspended = true;
      },
    ],
  ])('leaves it to the editor from %s', async (_case, from, arrange) => {
    arrange();
    await go(from);
    expect(await go(EDITOR)).toBe(true);
    expect(reads).toBe(0);
    expect(ask).not.toHaveBeenCalled();
  });

  it('lets the editor say what is wrong with a project that cannot be read', async () => {
    status = 500;
    await go('/games');
    expect(await go(EDITOR)).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('is no longer wanted once somebody goes elsewhere', async () => {
    let wanted: (() => boolean) | undefined;
    let settle: (answer: 'away') => void = () => undefined;
    ask.mockImplementation((_project, stillWanted) => {
      wanted = stillWanted;
      return new Promise((resolve) => {
        settle = resolve;
      });
    });
    await go('/games');
    const opening = go(EDITOR);
    await vi.waitFor(() => {
      expect(wanted?.()).toBe(true);
    });
    await go('/hub');
    expect(wanted?.()).toBe(false);
    settle('away');
    expect(await opening).toBe(false);
    expect(TestBed.inject(Router).url).toBe('/hub');
  });
});
