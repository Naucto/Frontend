import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  ButtonDirective,
  DialogShellComponent,
  FieldComponent,
  InputDirective,
  ToastService,
} from '@naucto/ui';

import { AuthStore } from '../../core/auth/auth.store';
import { passwordRefusal } from './proof-failure';
import { ProviderProofsComponent } from './provider-proofs.component';
import { SensitiveQuestion } from './sensitive-question';

/** The words come translated. */
export interface SensitiveConfirmDialogData {
  title: string;
  /** What goes and what that means, a paragraph each. */
  message: readonly string[];
  confirmLabel: string;
  /** Said when the change failed for a reason of its own; the dialog stays, to try again. */
  failed: string;
  danger?: boolean;
  hasPassword: boolean;
  /** Resolves with what the dialog closes with: false when there is nothing left to try. */
  change: (limit: AbortSignal) => Promise<boolean>;
}

/**
 * A yes or no before a sensitive change, which asks who this is in the same dialog when the last
 * sign-in is too old. It makes the change itself, and closes with `true` once that is done. When the
 * session ended meanwhile it steps aside for the app-wide prompt that says so.
 */
@Component({
  selector: 'nc-sensitive-confirm-dialog',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    DialogShellComponent,
    FieldComponent,
    InputDirective,
    ProviderProofsComponent,
  ],
  templateUrl: './sensitive-confirm.dialog.html',
  providers: [SensitiveQuestion],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SensitiveConfirmDialog {
  protected readonly data = inject<SensitiveConfirmDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly auth = inject(AuthStore);
  private readonly i18n = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  private readonly confirm = viewChild<unknown, ElementRef<HTMLElement>>('confirm', {
    read: ElementRef,
  });

  protected readonly question = inject(SensitiveQuestion);
  protected readonly password = signal('');
  /** What the server refused in the password, under it until the next try. */
  protected readonly refusal = signal<string | null>(null);
  protected readonly busy = signal(false);

  constructor() {
    this.question.begin(this.data.hasPassword);
  }

  protected async submit(): Promise<void> {
    if (this.busy() || (this.question.asksPassword() && !this.password())) {
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      if (this.question.asksPassword() && !(await this.prove())) {
        return;
      }
      await this.question.act(async (limit) => {
        this.ref.close(await this.data.change(limit));
      });
    } catch (error) {
      if (!this.auth.isAuthenticated()) {
        this.ref.close(false);
      } else if (!this.question.raisedBy(error, this.field)) {
        this.toasts.show(this.data.failed, 'error');
        this.question.keepFocus(this.confirm);
      }
    } finally {
      this.busy.set(false);
    }
  }

  private async prove(): Promise<boolean> {
    try {
      await this.auth.reauthenticate({ password: this.password() });
      this.question.answered();
      return true;
    } catch (error) {
      if (!this.auth.isAuthenticated()) {
        this.ref.close(false);
        return false;
      }
      this.refusal.set(passwordRefusal(error));
      if (this.refusal()) {
        this.field()?.nativeElement.focus();
      } else {
        this.toasts.show(this.i18n.translate('auth.proof.failed'), 'error');
      }
      return false;
    }
  }
}
