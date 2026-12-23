import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { type SignInMethod, userControllerDeleteMe } from '@naucto/api-client';
import {
  ButtonDirective,
  DialogShellComponent,
  FieldComponent,
  InputDirective,
  ToastService,
} from '@naucto/ui';

import { ApiError, unwrap } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { methodsAsked } from '../../core/auth/reauthentication';
import { ProviderProofsComponent } from '../../shared/auth/provider-proofs.component';

export interface DeleteAccountDialogData {
  hasPassword: boolean;
}

/**
 * Deletes the account, and asks who this is first when the last sign-in is too old: the password,
 * or the outside account that stands for it. Closes with `true` once the account is gone.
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
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DeleteAccountDialog {
  private readonly auth = inject(AuthStore);
  private readonly i18n = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  protected readonly password = signal('');
  protected readonly wrong = signal(false);
  protected readonly busy = signal(false);
  protected readonly asksPassword = signal(
    inject<DeleteAccountDialogData>(DIALOG_DATA).hasPassword && !this.auth.isRecent(),
  );
  /** The outside accounts to prove it with, once the server asked and there is no password. */
  protected readonly outside = signal<readonly SignInMethod[]>([]);

  protected async submit(): Promise<void> {
    if (this.busy() || (this.asksPassword() && !this.password())) {
      return;
    }
    this.busy.set(true);
    this.wrong.set(false);
    try {
      unwrap(
        await userControllerDeleteMe({
          body: {
            confirmation: 'DELETE',
            removePublishedGames: false,
            ...(this.asksPassword() ? { password: this.password() } : {}),
          },
        }),
      );
      this.ref.close(true);
    } catch (error) {
      this.explain(error);
    } finally {
      this.busy.set(false);
    }
  }

  private explain(error: unknown): void {
    const methods = methodsAsked(error);
    if (methods) {
      this.asksPassword.set(methods.includes('password'));
      this.outside.set(this.asksPassword() ? [] : methods);
      return;
    }
    if (error instanceof ApiError && error.status === 401) {
      // The session ended with it: the app-wide prompt says so, and this dialog steps aside.
      if (!this.auth.isAuthenticated()) {
        this.ref.close();
        return;
      }
      this.wrong.set(true);
      this.field()?.nativeElement.focus();
      return;
    }
    this.toasts.show(this.i18n.translate('settings.deleteFailed'), 'error');
  }
}
