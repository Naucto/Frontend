import { ChangeDetectionStrategy, Component } from '@angular/core';
import type { ComponentFixture } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import {
  type EditableGame,
  type EngineOptions,
  type EngineState,
  LocalNetUi,
  type SharedTableSession,
} from '@naucto/engine';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, type MockInstance, vi } from 'vitest';

import { testProviders } from '../../testing/providers';
import { RuntimeHostService } from '../game-screen/runtime-host.service';
import { installLayoutStubs } from '../hub/testing';
import { MiniNetEditorComponent, type MiniNetExample } from './mini-net-editor.component';
import { MiniSeatComponent } from './mini-seat.component';
import { pongBot } from './pong-bot';

const EXAMPLE: MiniNetExample = {
  lua: 'function _draw()\n  gfx.clear(1)\nend\n',
  bot: pongBot,
};

@Component({
  selector: 'nc-mini-net-editor-host',
  imports: [MiniNetEditorComponent],
  template: `
    <nc-mini-net-editor [example]="example" [autoplay]="false" />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class MiniNetEditorHarness {
  readonly example = EXAMPLE;
}

interface Started {
  fixture: ComponentFixture<MiniNetEditorHarness>;
  widget: MiniNetEditorComponent;
  seats: MiniSeatComponent[];
  mount: MockInstance<RuntimeHostService['mount']>;
}

const start = async (): Promise<Started> => {
  installLayoutStubs();
  const mount = vi.spyOn(RuntimeHostService.prototype, 'mount').mockReturnValue(null);
  const { fixture } = await render(MiniNetEditorHarness, { providers: testProviders() });
  await fixture.whenStable();
  const widget = fixture.debugElement.query(By.directive(MiniNetEditorComponent))
    .componentInstance as MiniNetEditorComponent;
  const seats = fixture.debugElement
    .queryAll(By.directive(MiniSeatComponent))
    .map((seat) => seat.componentInstance as MiniSeatComponent);
  return { fixture, widget, seats, mount };
};

/** What the engine tells a runtime as it starts, pauses or stops. */
const enter = (runtime: RuntimeHostService, state: EngineState): void => {
  (runtime as unknown as { setState(next: EngineState): void }).setState(state);
};

const netUisOf = (widget: MiniNetEditorComponent): readonly LocalNetUi[] =>
  (widget as unknown as { netUis: () => readonly LocalNetUi[] }).netUis();

const gameOf = (widget: MiniNetEditorComponent): EditableGame =>
  (widget as unknown as { game: () => EditableGame }).game();

const opened = (netUi: LocalNetUi, as: 'host' | 'join'): Promise<SharedTableSession | null> =>
  new Promise((resolve) => {
    if (as === 'host') {
      netUi.host({ maxPlayers: 2 }, resolve);
    } else {
      netUi.join(resolve);
    }
  });

/** The shared transport's button: the last of its name, after each idle screen's own Play. */
const transportButton = (name: string): HTMLElement => {
  const button = screen.getAllByRole('button', { name }).at(-1);
  if (!button) {
    throw new Error(`no ${name} button`);
  }
  return button;
};

/** Faked before the widget starts, so its own intervals run on the test's clock. */
const TIMERS = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] as const;

describe('MiniNetEditorComponent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('runs two players with the network, each through its own way into one room', async () => {
    const { mount, seats } = await start();
    expect(seats).toHaveLength(2);
    const opts = mount.mock.calls.map((call) => call[2] as Pick<EngineOptions, 'apis' | 'netUi'>);
    expect(opts).toHaveLength(2);
    // No `apis` given: every API a game is written against, `net` with them.
    expect(opts.map((opt) => opt.apis)).toEqual([undefined, undefined]);
    const [first, second] = opts.map((opt) => opt.netUi);
    expect(first).toBeInstanceOf(LocalNetUi);
    expect(second).toBeInstanceOf(LocalNetUi);
    expect(first).not.toBe(second);
    expect(seats[0]?.runtime).not.toBe(seats[1]?.runtime);
  });

  it('starts both games together and holds H on the first, then J on the second', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS] });
    const { seats } = await start();
    const [host, guest] = seats.map((seat) => seat.runtime);
    if (!host || !guest) {
      throw new Error('two seats');
    }
    const play = vi.spyOn(guest, 'play').mockImplementation(() => {
      guest.state.set('running');
    });
    host.state.set('running');
    enter(host, 'running');
    expect(play).toHaveBeenCalledOnce();
    const keys = (): string[][] =>
      seats.map((seat) => [...(seat as unknown as { held: Set<string> }).held]);

    vi.advanceTimersByTime(630);
    expect(keys()).toEqual([['h'], []]);
    vi.advanceTimersByTime(600);
    expect(keys()).toEqual([['h'], ['j']]);
  });

  it('lets go of the key once the player is in the session, and presses none for one already in', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS] });
    const { widget, seats } = await start();
    const [hostUi, guestUi] = netUisOf(widget);
    if (!hostUi || !guestUi) {
      throw new Error('two seats');
    }
    for (const seat of seats) {
      seat.runtime.state.set('running');
    }
    enter(seats[0]?.runtime ?? new RuntimeHostService(), 'running');
    const keys = (): string[][] =>
      seats.map((seat) => [...(seat as unknown as { held: Set<string> }).held]);
    vi.advanceTimersByTime(630);
    expect(keys()).toEqual([['h'], []]);

    await opened(hostUi, 'host');
    await opened(guestUi, 'join');
    vi.advanceTimersByTime(630);
    expect(keys()).toEqual([[], []]);
  });

  it('puts both players in the session when a screen’s own Play gave it the keyboard', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS] });
    const { fixture, seats } = await start();
    fixture.debugElement
      .queryAll(By.css('nc-mini-seat'))[1]
      ?.nativeElement.dispatchEvent(new FocusEvent('focusin'));
    for (const seat of seats) {
      seat.runtime.state.set('running');
    }
    enter(seats[1]?.runtime ?? new RuntimeHostService(), 'running');
    const keys = (): string[][] =>
      seats.map((seat) => [...(seat as unknown as { held: Set<string> }).held]);

    vi.advanceTimersByTime(1230);
    expect(seats[1]?.focused()).toBe(true);
    expect(keys()).toEqual([['h'], ['j']]);
  });

  it('draws no Restart of its own over a game that stopped: the transport restarts both', async () => {
    const { fixture, seats } = await start();
    seats[0]?.runtime.state.set('halted');
    fixture.detectChanges();
    expect(screen.queryByText('The game stopped on an error')).toBeNull();
    const restart = seats.map((seat) => vi.spyOn(seat.runtime, 'restart'));

    await userEvent.click(transportButton('Play'));
    expect(restart[0]).toHaveBeenCalledOnce();
    await userEvent.click(transportButton('Restart'));
    expect(restart.map((spy) => spy.mock.calls.length)).toEqual([2, 1]);
  });

  it('plays both from idle once each, the second started by the first', async () => {
    const { seats } = await start();
    const [host, guest] = seats.map((seat) => seat.runtime);
    if (!host || !guest) {
      throw new Error('two seats');
    }
    const plays = [host, guest].map((runtime) =>
      vi.spyOn(runtime, 'play').mockImplementation(() => {
        runtime.state.set('running');
        enter(runtime, 'running');
      }),
    );
    const restart = vi.spyOn(guest, 'restart');

    await userEvent.click(transportButton('Play'));
    expect(plays.map((spy) => spy.mock.calls.length)).toEqual([1, 1]);
    expect(restart).not.toHaveBeenCalled();
  });

  it('turns off the transport where the browser gives no WebGL2', async () => {
    const { fixture, seats } = await start();
    seats[0]?.runtime.unsupported.set(true);
    fixture.detectChanges();
    expect(transportButton('Play')).toBeDisabled();
    expect(transportButton('Restart')).toBeDisabled();
  });

  it('lets a bot play the screen without the keyboard, and not the one a click gave it to', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS] });
    const { fixture, widget, seats } = await start();
    const [hostUi, guestUi] = netUisOf(widget);
    if (!hostUi || !guestUi) {
      throw new Error('two seats');
    }
    const session = await opened(hostUi, 'host');
    await opened(guestUi, 'join');
    session?.setValue('playing', true);
    session?.setValue('pads.left', 0);
    session?.setValue('pads.right', 0);
    session?.setValue('ball.y', 150);
    for (const seat of seats) {
      seat.runtime.state.set('running');
    }
    fixture.debugElement
      .queryAll(By.css('nc-mini-seat'))[1]
      ?.nativeElement.dispatchEvent(new FocusEvent('focusin'));
    const hold = vi.spyOn(MiniSeatComponent.prototype, 'hold');

    vi.advanceTimersByTime(30);
    expect(hold.mock.contexts).toEqual([seats[0]]);
    expect(hold).toHaveBeenCalledWith(['ArrowDown']);
  });

  it('shows the first player’s net.state beside the second’s copy, in orange while it lags', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS] });
    const { widget, fixture } = await start();
    (widget as unknown as { latency: { set(ms: number): void } }).latency.set(300);
    screen.getByRole('tab', { name: 'Net' }).click();
    fixture.detectChanges();
    const [hostUi, guestUi] = netUisOf(widget);
    if (!hostUi || !guestUi) {
      throw new Error('two seats');
    }
    const session = await opened(hostUi, 'host');
    await opened(guestUi, 'join');
    session?.setValue('ball.x', 152);
    await vi.advanceTimersByTimeAsync(150);
    fixture.detectChanges();

    const row = screen.getByRole('rowheader', { name: 'ball.x' }).closest('tr');
    const [host, copy] = [...(row?.querySelectorAll('td') ?? [])];
    expect(host).toHaveTextContent('152');
    expect(copy).toHaveTextContent('nil');
    expect(copy?.querySelector('span')).toHaveClass('text-orange-ink');
    expect(screen.getByText(/patch ball\.x=152/u)).toBeInTheDocument();
  });

  it('reads a lock and a queue of net.state as what they are', async () => {
    vi.useFakeTimers({ toFake: [...TIMERS] });
    const { widget, fixture } = await start();
    screen.getByRole('tab', { name: 'Net' }).click();
    fixture.detectChanges();
    const [hostUi] = netUisOf(widget);
    if (!hostUi) {
      throw new Error('two seats');
    }
    const session = await opened(hostUi, 'host');
    session?.declareObject('door', 'lock');
    session?.declareObject('jobs', 'queue');
    await vi.advanceTimersByTimeAsync(150);
    fixture.detectChanges();

    const cells = (path: string): string[] =>
      [
        ...(screen.getByRole('rowheader', { name: path }).closest('tr')?.querySelectorAll('td') ??
          []),
      ].map((cell) => cell.textContent.trim());
    expect(cells('door')).toEqual(['lock(nil)', 'nil']);
    expect(cells('jobs')).toEqual(['queue(0)', 'nil']);
  });

  it('opens another room and builds the example again on Reset, and closes the first', async () => {
    const { widget, fixture } = await start();
    const before = gameOf(widget);
    const room = (widget as unknown as { room: () => { destroy(): void } }).room();
    const destroy = vi.spyOn(room, 'destroy');
    const [netUi] = netUisOf(widget);

    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    fixture.detectChanges();
    expect(gameOf(widget)).not.toBe(before);
    expect(netUisOf(widget)[0]).not.toBe(netUi);
    expect(destroy).toHaveBeenCalledOnce();
  });

  it('closes its room when it goes', async () => {
    const { widget, fixture } = await start();
    const room = (widget as unknown as { room: () => { destroy(): void } }).room();
    const destroy = vi.spyOn(room, 'destroy');
    fixture.destroy();
    expect(destroy).toHaveBeenCalledOnce();
  });
});
