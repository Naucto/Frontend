import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { ChangeItem, Decision } from '@naucto/engine';

import { DiffStore } from './diff.store';
import { HunkActionsComponent } from './hunk-actions.component';

/**
 * One change, decided where the thing it changes is: what it was struck beside what it becomes,
 * where that is a word or a number, and its accept and reject. Comparing decides nothing.
 */
@Component({
  selector: 'nc-diff-change',
  imports: [TranslocoDirective, HunkActionsComponent],
  templateUrl: './diff-change.component.html',
  host: { class: 'flex min-w-0 flex-wrap items-center gap-1' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiffChangeComponent {
  readonly item = input.required<ChangeItem>();
  protected readonly diff = inject(DiffStore);

  protected readonly decision = computed<Decision>(() => this.diff.decisionOf(this.item().key));

  /** A field's old and new value; null for a change that is seen in the thing itself. */
  protected readonly values = computed<{ before: string; after: string } | null>(() => {
    const item = this.item();
    switch (item.type) {
      case 'sheet-size':
      case 'map-size':
        return {
          before: `${String(item.before.width)} × ${String(item.before.height)}`,
          after: `${String(item.after.width)} × ${String(item.after.height)}`,
        };
      case 'sheet-name':
      case 'map-name':
      case 'palette':
        return { before: item.before, after: item.after };
      default:
        return null;
    }
  });

  protected readonly acceptKey = computed(() => {
    switch (this.item().kind) {
      case 'NEW':
        return 'editor.diff.add';
      case 'DELETED':
        return 'editor.diff.delete';
      default:
        return 'editor.diff.accept';
    }
  });
  protected readonly rejectKey = computed(() => {
    switch (this.item().kind) {
      case 'NEW':
        return 'editor.diff.discard';
      case 'DELETED':
        return 'editor.diff.keep';
      default:
        return 'editor.diff.reject';
    }
  });
}
