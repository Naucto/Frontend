import {
  afterNextRender,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  Injector,
  input,
  output,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { Decision } from '@naucto/engine';
import {
  ButtonDirective,
  ChipComponent,
  JoinedDirective,
  LooksOnlyDirective,
  MarkComponent,
} from '@naucto/ui';

/**
 * Accept and reject one change, or a group of them, as one joined pair: accept in jade, reject
 * raised. Once decided, the pair gives way to a chip of what was decided and an undo.
 *
 * It decides and writes nothing itself: diff mode closes every control that writes, so the pair is
 * let through as one that only looks, and the store applies what was kept later, in one step.
 */
@Component({
  selector: 'nc-hunk-actions',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    ChipComponent,
    JoinedDirective,
    LooksOnlyDirective,
    MarkComponent,
  ],
  templateUrl: './hunk-actions.component.html',
  host: { class: 'inline-flex shrink-0 items-center gap-1' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HunkActionsComponent {
  readonly decision = input<Decision>('pending');
  /** Marks alone, for a row with no room for words. */
  readonly iconOnly = input(false, { transform: booleanAttribute });
  /** The catalogue keys of the two words, for a change that reads better as "Create file". */
  readonly acceptKey = input('editor.diff.accept');
  readonly rejectKey = input('editor.diff.reject');
  readonly decided = output<Decision>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);

  /** A decision takes away the button it was made on: the keyboard goes on from what replaces it. */
  protected decide(decision: Decision, event: MouseEvent): void {
    event.stopPropagation();
    this.decided.emit(decision);
    const byKeyboard = event.detail === 0;
    if (byKeyboard) {
      afterNextRender(
        () => {
          this.host.nativeElement.querySelector('button')?.focus();
        },
        { injector: this.injector },
      );
    }
  }
}
