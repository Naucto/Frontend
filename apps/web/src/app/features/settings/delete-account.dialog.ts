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
import { userControllerDeleteMe } from '@naucto/api-client';
import {
  ButtonDirective,
  DialogShellComponent,
  FieldComponent,
  InputDirective,
  ToastService,
} from '@naucto/ui';

import { ApiError, unwrap } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { ProviderProofsComponent } from '../../shared/auth/provider-proofs.component';
import { SensitiveQuestion } from '../../shared/auth/sensitive-question';

export interface DeleteAccountDialogData {
  hasPassword: boolean;
}

/**
 * Deletes the account, and asks who this is first when the last sign-in is too old: the password,
 * or the outside account that stands for it. A proof deletes nothing by itself: only the Delete
 * button does. Closes with `true` once the account is gone.
 */
@Component({
  selector: 'nc-delete-account-dialog',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    DialogShellComponent,
    FieldComponent,
    InputDirective,
    ProviderProofsComponent,
  ],
  templateUrl: './delete-account.dialog.html',
  providers: [SensitiveQuestion],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeleteAccountDialog {
  private readonly auth = inject(AuthStore);
  private readonly i18n = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');
  private readonly whatGoes = viewChild<ElementRef<HTMLElement>>('whatGoes');
  private readonly confirm = viewChild<unknown, ElementRef<HTMLElement>>('confirm', {
    read: ElementRef,
  });

  protected readonly password = signal('');
  protected readonly wrong = signal(false);
  protected readonly busy = signal(false);
  protected readonly question = inject(SensitiveQuestion);

  constructor() {
    this.question.begin(inject<DeleteAccountDialogData>(DIALOG_DATA).hasPassword);
  }

  /** The focus goes back to what is about to go, and not to Delete, which a stray Enter would press. */
  protected proven(): void {
    this.question.answered();
    this.question.keepFocus(this.whatGoes);
  }

  protected async submit(): Promise<void> {
    if (this.busy() || (this.question.asksPassword() && !this.password())) {
      return;
    }
    this.busy.set(true);
    this.wrong.set(false);
    try {
      await this.question.act(async (signal) => {
        unwrap(
          await userControllerDeleteMe({
            body: {
              confirmation: 'DELETE',
              removePublishedGames: false,
              ...(this.question.asksPassword() ? { password: this.password() } : {}),
            },
            signal,
          }),
        );
        this.ref.close(true);
      });
    } catch (error) {
      this.explain(error);
    } finally {
      this.busy.set(false);
    }
  }

  private explain(error: unknown): void {
    if (this.question.raisedBy(error, this.field)) {
      return;
    }
    // The session ended with it: the app-wide prompt says so, and this dialog steps aside.
    if (!this.auth.isAuthenticated()) {
      this.ref.close();
      return;
    }
    if (error instanceof ApiError && error.status === 401) {
      this.wrong.set(true);
      this.field()?.nativeElement.focus();
      return;
    }
    this.toasts.show(this.i18n.translate('settings.deleteFailed'), 'error');
    this.question.keepFocus(this.confirm);
  }
}
