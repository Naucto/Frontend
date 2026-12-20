import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { EditableGame, NetUi } from '@naucto/engine';
import { ChipComponent, IconComponent, StatComponent } from '@naucto/ui';

import { GameScreenComponent } from '../game-screen/game-screen.component';
import { RuntimeHostService } from '../game-screen/runtime-host.service';

/**
 * One player of a two-screen example: who they are in the session, and their screen, on a runtime
 * of its own whatever the page provides. The widget presses keys on it for the reader (to host, to
 * join, for a bot) until the reader clicks the screen, which gives it the keyboard.
 */
@Component({
  selector: 'nc-mini-seat',
  imports: [TranslocoDirective, ChipComponent, IconComponent, StatComponent, GameScreenComponent],
  providers: [RuntimeHostService],
  templateUrl: './mini-seat.component.html',
  host: {
    class: 'block',
    '(focusin)': 'takeKeyboard()',
    '(focusout)': 'focused.set(false)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiniSeatComponent {
  readonly player = input.required<number>();
  readonly game = input.required<EditableGame>();
  /** Read when a game is mounted, as the screen reads it. */
  readonly netUi = input.required<NetUi>();
  readonly role = input<'host' | 'joined' | null>(null);
  /** The line's round trip, in milliseconds. */
  readonly roundTrip = input(0);
  readonly mounted = output();

  readonly runtime = inject(RuntimeHostService);
  /** The reader's keyboard is on this screen: nothing is pressed on it for them. */
  readonly focused = signal(false);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly held = new Set<string>();

  /** The canvas listens to the keyboard, so what is pressed for the reader is sent to it. */
  private send(key: string, down: boolean): void {
    this.host.nativeElement
      .querySelector('canvas')
      ?.dispatchEvent(new KeyboardEvent(down ? 'keydown' : 'keyup', { key }));
  }

  /** Holds these keys, and lets go of the others it held. */
  hold(keys: readonly string[]): void {
    for (const key of [...this.held]) {
      if (!keys.includes(key)) {
        this.held.delete(key);
        this.send(key, false);
      }
    }
    for (const key of keys) {
      if (!this.held.has(key)) {
        this.held.add(key);
        this.send(key, true);
      }
    }
  }

  /** What was held for the reader is let go before their own keys come. */
  protected takeKeyboard(): void {
    this.hold([]);
    this.focused.set(true);
  }
}
