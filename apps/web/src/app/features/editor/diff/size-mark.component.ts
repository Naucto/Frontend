import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { GridSizeChange } from '@naucto/engine';

import { DiffStore } from './diff.store';

/**
 * A sheet or a map that changes size, over the surface that shows it: its old bounds dashed, its
 * new ones in jade with what they add, and a wash over the part that is new. The surface is as
 * large as the grid is shown.
 */
@Component({
  selector: 'nc-size-mark',
  imports: [TranslocoDirective],
  templateUrl: './size-mark.component.html',
  host: { class: 'pointer-events-none absolute inset-0 block', 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SizeMarkComponent {
  readonly change = input.required<GridSizeChange>();
  /** Pixels a sheet counts for a row of sprites; 1 where the grid is counted in tiles. */
  readonly unit = input(1);
  readonly label = input(true);
  private readonly diff = inject(DiffStore);

  protected readonly open = computed(() => this.diff.isOpen(this.change()));
  /** The old and new bounds, as shares of the new ones where those are the larger. */
  protected readonly box = computed(() => {
    const { before, after } = this.change();
    return {
      oldW: Math.min(100, (before.width / after.width) * 100),
      oldH: Math.min(100, (before.height / after.height) * 100),
      columns: Math.round((after.width - before.width) / this.unit()),
      rows: Math.round((after.height - before.height) / this.unit()),
      size: `${String(after.width)} × ${String(after.height)}`,
    };
  });

  protected signed(count: number): string {
    return count > 0 ? `+${String(count)}` : String(count);
  }
}
