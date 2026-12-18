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
import { ChipComponent } from '@naucto/ui';

import { DiffStore } from './diff.store';
import { HunkActionsComponent } from './hunk-actions.component';

const ACCEPT = { NEW: 'editor.diff.create', DELETED: 'editor.diff.delete' } as const;
/** What all the changes of are decided at once, as a code file is. */
export type DiffEntry = 'sheet' | 'map' | 'palette' | 'instrument' | 'pattern' | 'sfx' | 'music';

const REJECT = { NEW: 'editor.diff.discard', DELETED: 'editor.diff.keep' } as const;

/**
 * The accept and reject of a change, or of several decided together, put beside what changes. A
 * thing added or removed whole says so in its words, and so does an `entry` taken with every change
 * in it. Comparing decides nothing.
 */
@Component({
  selector: 'nc-diff-change',
  imports: [TranslocoDirective, ChipComponent, HunkActionsComponent],
  templateUrl: './diff-change.component.html',
  host: { class: 'inline-flex shrink-0 items-center gap-1 empty:hidden' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiffChangeComponent {
  readonly items = input.required<readonly ChangeItem[]>();
  readonly words = input(false, { transform: booleanAttribute });
  readonly entry = input<DiffEntry>();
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
    const entry = this.entry();
    if (entry) {
      return `editor.diff.acceptAllOf.${entry}`;
    }
    const whole = this.whole();
    return whole ? ACCEPT[whole] : 'editor.diff.accept';
  });
  protected readonly rejectKey = computed(() => {
    const entry = this.entry();
    if (entry) {
      return `editor.diff.rejectAllOf.${entry}`;
    }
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
