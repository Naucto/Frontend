import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { ButtonDirective, MarkComponent, ToastService } from '@naucto/ui';

/** How long the button stands as its own answer. */
const COPIED_MS = 2000;

/** Copies a text, from inside the frame that shows it, and says so in place. */
@Component({
  selector: 'nc-copy-button',
  imports: [TranslocoDirective, ButtonDirective, MarkComponent],
  templateUrl: './copy-button.component.html',
  host: { class: 'inline-flex' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CopyButtonComponent {
  readonly text = input.required<string>();
  readonly label = input.required<string>();
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  protected readonly copied = signal(false);

  protected copy(): void {
    void navigator.clipboard.writeText(this.text()).then(
      () => {
        this.copied.set(true);
        setTimeout(() => {
          this.copied.set(false);
        }, COPIED_MS);
      },
      () => {
        this.toasts.show(this.transloco.translate('game.share.copyFailed'), 'error');
      },
    );
  }
}
