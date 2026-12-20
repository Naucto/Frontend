import { ChangeDetectionStrategy, Component, inject, viewChild } from '@angular/core';
import {
  ALLOW_ALL,
  type ApiRegistry,
  defaultApis,
  EditableGame,
  LocalNetUi,
  LocalRoom,
} from '@naucto/engine';
import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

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
    expect(screen.getByRole('alert').textContent).toContain('This browser cannot run games');
    expect(screen.getByRole('button', { name: 'Play' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Restart' })).toBeDisabled();
  });

  it('says it in the editor as well, where the console alone would stay empty', async () => {
    const { fixture } = await render(DebugHostHarness, { providers: testProviders() });
    fixture.componentInstance.own.unsupported.set(true);
    fixture.detectChanges();
    expect(screen.getByRole('alert').textContent).toContain('This browser cannot run games');
  });
});
