import { ChangeDetectionStrategy, Component, inject, signal, viewChild } from '@angular/core';
import {
  ALLOW_ALL,
  type ApiRegistry,
  defaultApis,
  EditableGame,
  type Engine,
  LocalNetUi,
  LocalRoom,
} from '@naucto/engine';
import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import type { SessionInvite } from '../../core/net/net-bridge.service';
import { testProviders } from '../../testing/providers';
import { GameScreenComponent } from './game-screen.component';
import { RuntimeHostService } from './runtime-host.service';

/** Stands in for the editor shell, which owns the runtime its tabs read. */
@Component({
  selector: 'nc-runtime-owner',
  imports: [GameScreenComponent],
  providers: [RuntimeHostService],
  template: '<nc-game-screen [game]="null" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class RuntimeOwnerHarness {
  readonly own = inject(RuntimeHostService);
  readonly screen = viewChild.required(GameScreenComponent);
}

@Component({
  selector: 'nc-plain-host',
  imports: [GameScreenComponent],
  template: '<nc-game-screen [game]="null" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class PlainHostHarness {
  readonly screen = viewChild.required(GameScreenComponent);
}

@Component({
  selector: 'nc-offline-host',
  imports: [GameScreenComponent],
  template: '<nc-game-screen [game]="game" [apis]="apis" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class OfflineHostHarness {
  readonly game = new EditableGame(new Y.Doc());
  readonly apis: ApiRegistry = { sys: defaultApis().sys };
  readonly screen = viewChild.required(GameScreenComponent);
}

@Component({
  selector: 'nc-local-host',
  imports: [GameScreenComponent],
  template: '<nc-game-screen [game]="game" [netUi]="netUi" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class LocalNetHarness {
  readonly game = new EditableGame(new Y.Doc());
  readonly netUi = new LocalNetUi(new LocalRoom(), ALLOW_ALL);
  readonly screen = viewChild.required(GameScreenComponent);
}

// jsdom has no ResizeObserver, and the screen measures the room it is given through one.
beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe(): void {}
      disconnect(): void {}
    },
  );
});

describe('GameScreenComponent runtime ownership', () => {
  it('reuses the runtime its host provides', async () => {
    // The editor's CODE and GAME tabs inject the shell's instance: if the screen made its own,
    // their error and FPS readouts would watch an engine that is never mounted.
    const { fixture } = await render(RuntimeOwnerHarness, { providers: testProviders() });
    const host = fixture.componentInstance;
    expect(host.screen().runtime).toBe(host.own);
  });

  it('mounts the game with the APIs it is given', async () => {
    const mount = vi.spyOn(RuntimeHostService.prototype, 'mount').mockReturnValue(null);
    const { fixture } = await render(OfflineHostHarness, { providers: testProviders() });
    const { game, apis } = fixture.componentInstance;
    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      game,
      expect.objectContaining({ apis }),
    );
    mount.mockRestore();
  });

  it('plays the game through its own netplay dialogs when given no network', async () => {
    const mount = vi.spyOn(RuntimeHostService.prototype, 'mount').mockReturnValue(null);
    const { fixture } = await render(OfflineHostHarness, { providers: testProviders() });
    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      fixture.componentInstance.game,
      expect.objectContaining({ netUi: fixture.componentInstance.screen().netBridge }),
    );
    mount.mockRestore();
  });

  it('plays the game on the network it is given instead of its netplay dialogs', async () => {
    const mount = vi.spyOn(RuntimeHostService.prototype, 'mount').mockReturnValue(null);
    const { fixture } = await render(LocalNetHarness, { providers: testProviders() });
    const { game, netUi } = fixture.componentInstance;
    expect(mount).toHaveBeenCalledWith(
      expect.any(HTMLCanvasElement),
      game,
      expect.objectContaining({ netUi }),
    );
    mount.mockRestore();
  });

  it('creates its own runtime when nothing above it provides one', async () => {
    const { fixture } = await render(PlainHostHarness, { providers: testProviders() });
    expect(fixture.componentInstance.screen().runtime).toBeInstanceOf(RuntimeHostService);
  });
});

/**
 * The frame of the keyboard's focus is a "you tabbed here": lit when Tab reaches the canvas, and
 * put out by the first key or press inside the screen, so it never sits over a game being played.
 */
describe('GameScreenComponent focus frame', () => {
  const setup = async (): Promise<{
    canvas: HTMLElement;
    framed: () => boolean;
    settle: () => Promise<void>;
    gameScreen: GameScreenComponent;
  }> => {
    const { fixture } = await render(PlainHostHarness, { providers: testProviders() });
    const canvas = screen.getByRole('application');
    return {
      canvas,
      framed: () => canvas.closest('[data-tabbed-in]') !== null,
      settle: () => fixture.whenStable(),
      gameScreen: fixture.componentInstance.screen(),
    };
  };

  it('frames the screen when Tab brings the keyboard to it, until the first key', async () => {
    const user = userEvent.setup();
    const { canvas, framed, settle } = await setup();
    await user.tab();
    await settle();
    expect(canvas).toHaveFocus();
    expect(framed()).toBe(true);

    await user.keyboard('{ArrowLeft}');
    await settle();
    expect(canvas).toHaveFocus();
    expect(framed()).toBe(false);
  });

  it('frames nothing for a press, and frames again when the keyboard comes back', async () => {
    const user = userEvent.setup();
    const { canvas, framed, settle } = await setup();
    await user.click(canvas);
    await settle();
    expect(canvas).toHaveFocus();
    expect(framed()).toBe(false);

    await user.tab();
    await user.tab({ shift: true });
    await settle();
    expect(canvas).toHaveFocus();
    expect(framed()).toBe(true);

    await user.pointer({ keys: '[MouseLeft]', target: canvas });
    await settle();
    expect(framed()).toBe(false);
  });

  it('frames nothing when the page hands it the keyboard after a key', async () => {
    const user = userEvent.setup();
    const { canvas, framed, settle, gameScreen } = await setup();
    await user.keyboard('{Enter}');
    gameScreen.focus();
    await settle();
    expect(canvas).toHaveFocus();
    expect(framed()).toBe(false);
  });

  it('puts the frame out when the keyboard leaves', async () => {
    const user = userEvent.setup();
    const { canvas, framed, settle } = await setup();
    await user.tab();
    await user.tab();
    await settle();
    expect(canvas).not.toHaveFocus();
    expect(framed()).toBe(false);
  });
});

@Component({
  selector: 'nc-debug-host',
  imports: [GameScreenComponent],
  providers: [RuntimeHostService],
  template: '<nc-game-screen [game]="null" debug />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class DebugHostHarness {
  readonly own = inject(RuntimeHostService);
}

describe('GameScreenComponent on a halted game', () => {
  const halt = (host: RuntimeHostService): void => {
    host.state.set('halted');
    host.error.set({ phase: 'update', message: 'boom', kind: 'runtime', file: 'main', line: 3 });
  };

  it('tells a player the game stopped, where, and offers a restart', async () => {
    const { fixture } = await render(RuntimeOwnerHarness, { providers: testProviders() });
    const host = fixture.componentInstance.own;
    halt(host);
    fixture.detectChanges();
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('The game stopped on an error');
    expect(within(alert).getByText('main:3')).toBeInTheDocument();
    expect(within(alert).getByText('update: boom')).toBeInTheDocument();

    const restart = vi.spyOn(host, 'restart').mockImplementation(() => undefined);
    await userEvent.click(within(alert).getByRole('button', { name: 'Restart' }));
    expect(restart).toHaveBeenCalledOnce();
  });

  it('leaves the editor to its console', async () => {
    const { fixture } = await render(DebugHostHarness, { providers: testProviders() });
    halt(fixture.componentInstance.own);
    fixture.detectChanges();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('GameScreenComponent in a browser without WebGL2', () => {
  it('tells a player what to change, and closes the controls that would run it', async () => {
    const { fixture } = await render(RuntimeOwnerHarness, { providers: testProviders() });
    fixture.componentInstance.own.unsupported.set(true);
    fixture.detectChanges();
    expect(
      screen.getByRole('heading', { name: "This browser doesn't seem to support WebGL2" }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart' })).toBeDisabled();
  });

  it('says it in the editor as well', async () => {
    const { fixture } = await render(DebugHostHarness, { providers: testProviders() });
    fixture.componentInstance.own.unsupported.set(true);
    fixture.detectChanges();
    expect(
      screen.getByRole('heading', { name: "This browser doesn't seem to support WebGL2" }),
    ).toBeInTheDocument();
  });
});

@Component({
  selector: 'nc-auto-play-host',
  imports: [GameScreenComponent],
  template: '<nc-game-screen [game]="game" [invite]="invite()" [autoPlay]="true" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class AutoPlayHarness {
  readonly game = new EditableGame(new Y.Doc());
  readonly invite = signal<SessionInvite | null>(null);
}

/** Opened on a session the page has not heard about yet. */
@Component({
  selector: 'nc-auto-play-invited-host',
  imports: [GameScreenComponent],
  template: '<nc-game-screen [game]="game" [invite]="invite()" [autoPlay]="true" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class InvitedAutoPlayHarness {
  readonly game = new EditableGame(new Y.Doc());
  readonly invite = signal<SessionInvite | null>({
    uuid: 'room-1',
    code: null,
    session: undefined,
  });
}

describe('GameScreenComponent that plays on its own', () => {
  const mounted = (): { play: ReturnType<typeof vi.spyOn> } => {
    vi.spyOn(RuntimeHostService.prototype, 'mount').mockReturnValue({} as Engine);
    return { play: vi.spyOn(RuntimeHostService.prototype, 'play').mockReturnValue(undefined) };
  };

  it('starts the game once mounted and hands it the keyboard', async () => {
    const { play } = mounted();
    await render(AutoPlayHarness, { providers: testProviders() });
    expect(play).toHaveBeenCalledOnce();
    expect(screen.getByRole('application')).toHaveFocus();
    vi.restoreAllMocks();
  });

  it('waits for the session it was opened on to be known, then starts', async () => {
    const { play } = mounted();
    const { fixture } = await render(InvitedAutoPlayHarness, { providers: testProviders() });
    await fixture.whenStable();
    expect(play).not.toHaveBeenCalled();

    fixture.componentInstance.invite.set({
      uuid: 'room-1',
      code: null,
      session: { title: 'Friday night', host: 'louis', players: 2, maxPlayers: 4 },
    });
    await fixture.whenStable();
    expect(play).toHaveBeenCalledOnce();
    expect(screen.getByRole('application')).toHaveFocus();
    vi.restoreAllMocks();
  });

  it('does not start again when the session turns up after the player chose to play alone', async () => {
    const { play } = mounted();
    const { fixture } = await render(InvitedAutoPlayHarness, { providers: testProviders() });
    await fixture.whenStable();
    const gameScreen = fixture.debugElement.query((node) => node.name === 'nc-game-screen')
      .componentInstance as GameScreenComponent;
    gameScreen.playAlone();
    expect(play).toHaveBeenCalledOnce();

    fixture.componentInstance.invite.set({
      uuid: 'room-1',
      code: null,
      session: { title: 'Friday night', host: 'louis', players: 2, maxPlayers: 4 },
    });
    await fixture.whenStable();
    expect(play).toHaveBeenCalledOnce();
    vi.restoreAllMocks();
  });

  it('waits for a hidden tab to be shown', async () => {
    const { play } = mounted();
    let hidden = true;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
    const { fixture } = await render(AutoPlayHarness, { providers: testProviders() });
    await fixture.whenStable();
    expect(play).not.toHaveBeenCalled();

    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    await fixture.whenStable();
    expect(play).toHaveBeenCalledOnce();
    Reflect.deleteProperty(document, 'hidden');
    vi.restoreAllMocks();
  });

  it('leaves the keyboard where a person already put it', async () => {
    const { play } = mounted();
    const elsewhere = document.createElement('button');
    document.body.append(elsewhere);
    elsewhere.focus();
    await render(AutoPlayHarness, { providers: testProviders() });
    expect(play).toHaveBeenCalledOnce();
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
    vi.restoreAllMocks();
  });
});

/** In fullscreen the pointer is always over the screen: its rest is what puts the transport away. */
describe('GameScreenComponent transport in fullscreen', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    Reflect.deleteProperty(document, 'fullscreenElement');
    Reflect.deleteProperty(document, 'pointerLockElement');
  });

  const setup = async (): Promise<{
    host: RuntimeHostService;
    canvas: HTMLElement;
    shown: () => boolean;
    rest: (ms?: number) => void;
    point: (type: string, pointerType?: string) => void;
    setFullscreen: (on: boolean) => void;
  }> => {
    const { fixture } = await render(RuntimeOwnerHarness, { providers: testProviders() });
    vi.useFakeTimers();
    const canvas = screen.getByRole('application');
    const frame = canvas.closest('.game-frame');
    const host = fixture.componentInstance.own;
    const setFullscreen = (on: boolean): void => {
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        value: on ? frame : null,
      });
      document.dispatchEvent(new Event('fullscreenchange'));
      fixture.detectChanges();
    };
    host.state.set('running');
    setFullscreen(true);
    return {
      host,
      canvas,
      setFullscreen,
      shown: () => {
        fixture.detectChanges();
        return !frame?.hasAttribute('data-resting');
      },
      rest: (ms = 10_000) => {
        fixture.detectChanges();
        vi.advanceTimersByTime(ms);
      },
      point: (type, pointerType = 'mouse') => {
        const buttons = type === 'pointermove' && pointerType !== 'mouse' ? 1 : 0;
        canvas.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType, buttons }));
      },
    };
  };

  it('goes once the pointer has rested, and comes back when it moves', async () => {
    const { shown, rest, point } = await setup();
    expect(shown()).toBe(true);
    rest();
    expect(shown()).toBe(false);
    point('pointermove');
    expect(shown()).toBe(true);
    rest(1000);
    point('pointermove');
    rest(2000);
    expect(shown()).toBe(true);
    rest();
    expect(shown()).toBe(false);
  });

  it.each(['paused', 'idle', 'halted'] as const)('stays while the game is %s', async (state) => {
    const { host, shown, rest } = await setup();
    rest();
    expect(shown()).toBe(false);
    host.state.set(state);
    expect(shown()).toBe(true);
    rest();
    expect(shown()).toBe(true);
    // The delay is counted anew once the game runs again.
    host.state.set('running');
    expect(shown()).toBe(true);
    rest();
    expect(shown()).toBe(false);
  });

  it('is there again out of fullscreen', async () => {
    const { shown, rest, setFullscreen } = await setup();
    rest();
    setFullscreen(false);
    expect(shown()).toBe(true);
    rest();
    expect(shown()).toBe(true);
  });

  it('keeps its controls in the tab order while out of sight, and shows for the one in focus', async () => {
    const { shown, rest } = await setup();
    rest();
    expect(shown()).toBe(false);
    const pause = screen.getByRole('button', { name: 'Pause' });
    expect(pause.tabIndex).toBe(0);
    expect(pause.closest('div')).toHaveClass('opacity-0', 'has-focus-visible:opacity-100');
  });

  it('never goes on a device with no hover', async () => {
    const { shown, rest } = await setup();
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) => ({ matches: query === '(hover: none)' }) as MediaQueryList,
    );
    rest();
    expect(shown()).toBe(true);
  });

  it('comes back for a finger, and not for a mouse button, which the game reads', async () => {
    const { shown, rest, point } = await setup();
    rest();
    point('pointerdown');
    point('click');
    expect(shown()).toBe(false);
    // Not before the tap is over: the browser would give its click to a control that came back.
    point('pointerdown', 'touch');
    point('pointermove', 'touch');
    point('pointerup', 'touch');
    expect(shown()).toBe(false);
    point('click', 'touch');
    expect(shown()).toBe(true);
  });

  it.each(['mouse', 'touch'])(
    'stays under a %s that is pressing a control',
    async (pointerType) => {
      const { shown, rest } = await setup();
      rest(2000);
      screen
        .getByRole('button', { name: 'Pause' })
        .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }));
      rest(2000);
      expect(shown()).toBe(true);
      rest();
      expect(shown()).toBe(false);
    },
  );

  it('stays away while the game holds the pointer, which has no cursor to press it with', async () => {
    const { canvas, shown, rest, point } = await setup();
    rest();
    Object.defineProperty(document, 'pointerLockElement', { configurable: true, value: canvas });
    point('pointermove');
    expect(shown()).toBe(false);
  });
});
