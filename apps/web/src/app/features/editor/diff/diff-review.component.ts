import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  ButtonDirective,
  ChipComponent,
  DialogService,
  MarkComponent,
  ToastService,
} from '@naucto/ui';

import { DiffStore } from './diff.store';

/** How many doubtful lines are named, past which they are only counted. */
const DOUBTS_NAMED = 4;

/**
 * The right half of the bar while diff mode is on, in the place of Share and Publish: how far the
 * review has gone, a step to the previous and the next change in whatever editor holds it, and the
 * decision about everything left. Comparing two versions decides nothing, and says so instead.
 */
@Component({
  selector: 'nc-diff-review',
  imports: [TranslocoDirective, ButtonDirective, ChipComponent, MarkComponent],
  templateUrl: './diff-review.component.html',
  host: { class: 'flex items-center gap-1' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiffReviewComponent {
  protected readonly diff = inject(DiffStore);
  private readonly dialogs = inject(DialogService);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  /** Every change decided: what is left is writing the kept ones. */
  protected readonly settled = computed(() => this.diff.total() > 0 && !this.diff.pending().length);

  /** Accepts what is left, then writes every kept change: the review's last step. */
  protected async acceptAll(): Promise<void> {
    this.diff.decideAll('ok');
    const left = this.diff.pending();
    if (left[0]) {
      this.diff.focus(left[0]);
      this.toasts.show(
        this.transloco.translate('editor.diff.conflictsLeft', { n: left.length }),
        'info',
      );
      return;
    }
    await this.apply();
  }

  /** What to look at in the code, since no merge can put it right. */
  private doubtLines(): string[] {
    const doubts = this.diff.doubts();
    return (['computed', 'gone'] as const).flatMap((why) => {
      const held = doubts.filter((doubt) => doubt.why === why);
      if (!held.length) {
        return [];
      }
      const named = held.slice(0, DOUBTS_NAMED).map(({ file, line }) => `${file}:${String(line)}`);
      const at = [...named, ...(held.length > DOUBTS_NAMED ? ['…'] : [])].join(', ');
      const key = why === 'computed' ? 'editor.diff.spritesComputed' : 'editor.diff.spritesGone';
      return [this.transloco.translate(key, { n: held.length, at })];
    });
  }

  protected async apply(): Promise<void> {
    const kept = [...this.diff.decisions().values()].filter((decision) => decision === 'ok').length;
    const confirmed = await this.dialogs.confirm({
      title: this.transloco.translate('editor.diff.applyTitle'),
      message: [
        this.transloco.translate('editor.diff.applyMessage', { n: kept }),
        ...this.doubtLines(),
      ].join(' '),
      confirmLabel: this.transloco.translate('editor.diff.apply'),
    });
    if (!confirmed) {
      return;
    }
    try {
      const outcome = await this.diff.apply();
      if (outcome === 'applied') {
        this.toasts.show(this.transloco.translate('editor.diff.applied', { n: kept }), 'success');
      } else if (outcome === 'stale') {
        this.toasts.show(this.transloco.translate('editor.diff.reviewStale'), 'error');
      }
    } catch {
      // The project was not touched, and what was decided is still there to send again.
      this.toasts.show(this.transloco.translate('editor.diff.reviewNotSent'), 'error');
    }
  }
}
