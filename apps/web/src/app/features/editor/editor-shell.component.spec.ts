import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
  provideRouter,
  Router,
  RouteReuseStrategy,
  withComponentInputBinding,
} from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { uuidOf } from '@naucto/api-client/testing';
import { DialogService, ToastService } from '@naucto/ui';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { ProjectRouteReuseStrategy } from '../../app.config';
import { AuthStore } from '../../core/auth/auth.store';
import { PresenceStore } from '../../core/presence/presence.store';
import { EditorModeService } from '../../shared/editing/editor-mode.service';
import type { RuntimeHostService } from '../../shared/game-screen/runtime-host.service';
import { installMemoryStorage } from '../../testing/memory-storage';
import { testProviders } from '../../testing/providers';
import { DiffStore } from './diff/diff.store';
import { DocRequestService } from './docs/doc-request.service';
import EditorShellComponent from './editor-shell.component';
import { EditorRuntimeService } from './state/editor-runtime.service';
import { EditorUiStore } from './state/editor-ui.store';
import { SessionPresenceService } from './work-session/session-presence.service';
import { SessionSaveService } from './work-session/session-save.service';
import { WorkSessionService } from './work-session/work-session.service';

/**
 * A notification can navigate to a project other than the open one; the shell opens one session
 * per instance, so a change of `:id` has to build another shell.
 */
describe('EditorShellComponent', () => {
  const session = {
    doc: new Y.Doc(),
    game: null,
    status: signal('ready'),
    error: signal<string | null>(null),
    project: signal(null),
    isCollaborator: signal(true),
    preview: signal<'staff' | 'own' | null>(null),
    foreign: signal(false),
    open: vi.fn(() => Promise.resolve()),
    close: vi.fn(() => Promise.resolve()),
    setTab: vi.fn(),
  };

  const announce = vi.fn();
  const userId = signal<string | null>(null);
  const saves = { dirty: signal(false), save: vi.fn(() => Promise.resolve()) };

  beforeEach(() => {
    installMemoryStorage();
    session.status.set('ready');
    session.preview.set(null);
    userId.set(uuidOf(1));
    session.foreign.set(false);
    saves.dirty.set(false);
    saves.save.mockClear();
    announce.mockClear();
    session.open.mockClear();
    session.close.mockClear();
    session.setTab.mockClear();
    // jsdom has no ResizeObserver, and the shell measures the window through one.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        disconnect(): void {}
      },
    );
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [EditorShellComponent],
      providers: [
        ...testProviders(),
        provideRouter(
          [{ path: 'edit/:id', component: EditorShellComponent }],
          withComponentInputBinding(),
        ),
        { provide: RouteReuseStrategy, useClass: ProjectRouteReuseStrategy },
        DocRequestService,
        EditorModeService,
        EditorRuntimeService,
        EditorUiStore,
        { provide: WorkSessionService, useValue: session },
        { provide: SessionSaveService, useValue: saves },
        { provide: AuthStore, useValue: { userId } },
        {
          provide: SessionPresenceService,
          useValue: {
            collaborators: signal([]),
            setPlayer: vi.fn(),
            setView: () => undefined,
            peersIn: () => [],
          },
        },
        { provide: PresenceStore, useValue: { announce } },
        {
          provide: DiffStore,
          useValue: {
            on: signal(false),
            counts: signal({ code: 0, art: 0, map: 0, sound: 0, net: 0 }),
          },
        },
        { provide: DialogService, useValue: { open: vi.fn() } },
        { provide: ToastService, useValue: { show: vi.fn() } },
      ],
    });
    // The template and the shell's own providers are the shell's business: what is at stake here
    // is the class, and the providers would each build a session of their own.
    TestBed.overrideComponent(EditorShellComponent, { set: { template: '', providers: [] } });
  });

  it('opens the session on the id in the URL, and reopens it in a new shell when the id changes', async () => {
    const harness = await RouterTestingHarness.create();
    const first = await harness.navigateByUrl(`/edit/${uuidOf(7)}`, EditorShellComponent);
    expect(session.open).toHaveBeenCalledTimes(1);
    expect(session.open).toHaveBeenCalledWith(uuidOf(7));

    const second = await harness.navigateByUrl(`/edit/${uuidOf(9)}`, EditorShellComponent);

    expect(second).not.toBe(first);
    expect(session.close).toHaveBeenCalledTimes(1);
    expect(session.open).toHaveBeenCalledTimes(2);
    expect(session.open).toHaveBeenLastCalledWith(uuidOf(9));
  });

  it('tells no friend a game is being built while it is only looked at', async () => {
    session.preview.set('staff');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/edit/${uuidOf(7)}`, EditorShellComponent);

    expect(session.open).toHaveBeenCalledWith(uuidOf(7));
    expect(announce).not.toHaveBeenCalledWith(expect.objectContaining({ kind: 'BUILDING' }));
  });

  /** Until the session is open nobody knows whether it is a live one. */
  it('announces the game being built once the session is open as a live one, not before', async () => {
    session.status.set('joining');
    const harness = await RouterTestingHarness.create();
    await harness.navigateByUrl(`/edit/${uuidOf(7)}`, EditorShellComponent);
    expect(announce).not.toHaveBeenCalled();

    session.status.set('ready');
    harness.detectChanges();

    expect(announce).toHaveBeenCalledWith({ kind: 'BUILDING', projectId: uuidOf(7) });
  });

  describe('signed out from elsewhere', () => {
    const signOut = async (): Promise<(foreign: boolean) => void> => {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(`/edit/${uuidOf(7)}`, EditorShellComponent);
      saves.dirty.set(true);
      userId.set(null);
      harness.detectChanges();
      expect(saves.save).not.toHaveBeenCalled();
      return (foreign) => {
        session.foreign.set(foreign);
        userId.set(uuidOf(foreign ? 2 : 1));
        harness.detectChanges();
      };
    };

    it('saves what waited once the same person is back', async () => {
      const signIn = await signOut();
      signIn(false);
      expect(saves.save).toHaveBeenCalledTimes(1);
    });

    it('leaves the game to nobody else, unsaved', async () => {
      const signIn = await signOut();
      const go = vi.spyOn(TestBed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
      signIn(true);
      expect(go).toHaveBeenCalledWith('/hub');
      expect(saves.save).not.toHaveBeenCalled();
      // Nor is somebody else shown to their friends as the one building it.
      expect(announce).toHaveBeenLastCalledWith({ kind: 'IDLE' });
    });
  });

  describe('F1', () => {
    const state = signal<'running' | 'paused'>('paused');
    const press = (init: KeyboardEventInit = {}, claimed = false): KeyboardEvent => {
      const event = new KeyboardEvent('keydown', { key: 'F1', cancelable: true, ...init });
      if (claimed) {
        event.preventDefault();
      }
      document.dispatchEvent(event);
      return event;
    };

    const openOn = async (tab: 'code' | 'art'): Promise<InstanceType<typeof EditorUiStore>> => {
      const harness = await RouterTestingHarness.create();
      await harness.navigateByUrl(`/edit/${uuidOf(7)}`, EditorShellComponent);
      const ui = TestBed.inject(EditorUiStore);
      ui.setTab(tab);
      state.set('paused');
      TestBed.inject(EditorRuntimeService).host.set({ state } as unknown as RuntimeHostService);
      return ui;
    };

    it('opens the docs, closes them, and does neither again while the key is held', async () => {
      const ui = await openOn('code');
      expect(press().defaultPrevented).toBe(true);
      expect(ui.referenceOpen()).toBe(true);
      // Held, it still keeps the browser's own help away.
      expect(press({ repeat: true }).defaultPrevented).toBe(true);
      expect(ui.referenceOpen()).toBe(true);
      press();
      expect(ui.referenceOpen()).toBe(false);
    });

    it('is left alone on the other tabs', async () => {
      const ui = await openOn('art');
      expect(press().defaultPrevented).toBe(false);
      expect(ui.referenceOpen()).toBe(false);
    });

    /** The canvas claims every key it hears, whether the game plays or not. */
    it('is the game’s while it plays, and only then', async () => {
      const ui = await openOn('code');
      state.set('running');
      press({}, true);
      expect(ui.referenceOpen()).toBe(false);

      state.set('paused');
      press({}, true);
      expect(ui.referenceOpen()).toBe(true);
    });
  });
});
