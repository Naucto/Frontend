import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { LcdComponent } from '@naucto/ui';

import type { RuntimeHostService } from './runtime-host.service';

/** What a running game printed, marked by level, and whether it stopped on an error. */
@Component({
  selector: 'nc-console-lines',
  imports: [TranslocoDirective, LcdComponent],
  templateUrl: './console-lines.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConsoleLinesComponent {
  readonly runtime = input.required<RuntimeHostService>();
  /**
   * Only the last lines, for a place too small to scroll through them; every line when left out.
   * 0 shows none of them, which `slice(-0)` would read as all.
   */
  readonly limit = input<number>();
  protected readonly lines = computed(() => {
    const limit = this.limit();
    const lines = this.runtime().lines();
    return limit === undefined ? lines : lines.slice(Math.max(0, lines.length - limit));
  });
}
