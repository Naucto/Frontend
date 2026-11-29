import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { ChangeItem, Decision } from '@naucto/engine';

import { DiffStore } from './diff.store';
import { HunkActionsComponent } from './hunk-actions.component';

const ACCEPT = { NEW: 'editor.diff.create', DELETED: 'editor.diff.delete' } as const;
const REJECT = { NEW: 'editor.diff.discard', DELETED: 'editor.diff.keep' } as const;

/**
 * The accept and reject of a change, or of several decided together, put beside what changes. A
 * thing added or removed whole says so in its words. Comparing decides nothing.
 */
@Component({
  selector: 'nc-diff-change',
  imports: [TranslocoDirective, HunkActionsComponent],
  templateUrl: './diff-change.component.html',
  host: { class: 'inline-flex shrink-0 items-center gap-1 empty:hidden' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiffChangeComponent {
  readonly items = input.required<readonly ChangeItem[]>();
  readonly words = input(false, { transform: booleanAttribute });
  protected readonly diff = inject(DiffStore);

  protected readonly decision = computed<Decision>(() => this.diff.groupDecision(this.items()));
  protected readonly conflicted = computed(() =>
    this.items().some((item) => this.diff.conflicts().has(item.key)),
  );
  private readonly whole = computed(() => {
    const [item, ...more] = this.items();
    return item && !more.length && item.kind !== 'EDIT' ? item.kind : null;
  });
  protected readonly acceptKey = computed(() => {
    const whole = this.whole();
    return whole ? ACCEPT[whole] : 'editor.diff.accept';
  });
  protected readonly rejectKey = computed(() => {
    const whole = this.whole();
    return whole ? REJECT[whole] : 'editor.diff.reject';
  });

  protected decide(decision: Decision): void {
    this.diff.decide(
      this.items().map((item) => item.key),
      decision,
    );
  }
}
