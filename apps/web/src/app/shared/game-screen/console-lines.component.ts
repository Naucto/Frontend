import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { LcdComponent } from '@naucto/ui';

import { RuntimeHostService } from './runtime-host.service';

/**
 * What a running game printed, marked by level, and whether it stopped on an error. Given several
 * runtimes, the players of one example, it shows what they printed as one log in the order it was
 * printed, each line marked with its player: P1 for the first runtime, P2 for the second.
 */
@Component({
  selector: 'nc-console-lines',
  imports: [TranslocoDirective, LcdComponent],
  templateUrl: './console-lines.component.html',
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
  protected readonly lines = computed(() => {
    const limit = this.limit();
    const lines = this.runtimes()
      .flatMap((runtime, index) => runtime.lines().map((entry) => ({ entry, player: index + 1 })))
      // Stable, so what one player printed within the same millisecond keeps its order.
      .sort((a, b) => a.entry.time - b.entry.time);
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
}
