import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  viewChild,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { ConsoleEntry } from '@naucto/engine';
import { LcdComponent } from '@naucto/ui';

import { RuntimeHostService } from './runtime-host.service';

/**
 * What a running game printed, each line on the ground of its severity, and whether it stopped on
 * an error. It follows the last line, from the start again once the log is emptied. Given several
 * runtimes, the players of one example, it shows what they printed as one log in the order it was
 * printed, each line marked with its player: P1 for the first runtime, P2 for the second.
 */
@Component({
  selector: 'nc-console-lines',
  imports: [TranslocoDirective, LcdComponent],
  templateUrl: './console-lines.component.html',
  styleUrl: './console-lines.component.css',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConsoleLinesComponent {
  readonly runtime = input.required<RuntimeHostService | readonly RuntimeHostService[]>();
  /**
   * Only the last lines, for a place too small to scroll through them; every line when left out.
   * 0 shows none of them, which `slice(-0)` would read as all.
   */
  readonly limit = input<number>();
  private readonly runtimes = computed(() => {
    const runtime = this.runtime();
    return runtime instanceof RuntimeHostService ? [runtime] : runtime;
  });
  /** Each line is marked with its player: several runtimes are several players, one is none. */
  protected readonly marked = computed(() => this.runtimes().length > 1);
  private readonly printed = computed(() =>
    this.runtimes()
      .flatMap((runtime, index) => runtime.lines().map((entry) => ({ entry, player: index + 1 })))
      // Stable, so what one player printed within the same millisecond keeps its order.
      .sort((a, b) => a.entry.time - b.entry.time),
  );
  protected readonly lines = computed(() => {
    const limit = this.limit();
    const lines = this.printed();
    return limit === undefined ? lines : lines.slice(Math.max(0, lines.length - limit));
  });
  protected readonly silent = computed(() =>
    this.runtimes().every((runtime) => !runtime.lines().length),
  );
  protected readonly unsupported = computed(() =>
    this.runtimes().some((runtime) => runtime.unsupported()),
  );
  protected readonly halted = computed(() =>
    this.runtimes().flatMap((runtime, index) => (runtime.state() === 'halted' ? [index + 1] : [])),
  );
  private readonly lcd = viewChild(LcdComponent);
  private lastSeen: ConsoleEntry | undefined;

  constructor() {
    afterRenderEffect(() => {
      const printed = this.printed();
      // A run empties the log and may print again before anything is drawn, so an empty log is
      // not always seen: a line gone from it is.
      if (this.lastSeen && !printed.some(({ entry }) => entry === this.lastSeen)) {
        this.lcd()?.toEnd();
      }
      this.lastSeen = printed.at(-1)?.entry;
    });
  }
}
