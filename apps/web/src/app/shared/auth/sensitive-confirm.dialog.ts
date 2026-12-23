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
import { type SignInMethod } from '@naucto/api-client';
import {
  ButtonDirective,
  DialogShellComponent,
  FieldComponent,
  InputDirective,
  ToastService,
} from '@naucto/ui';

import { AuthStore } from '../../core/auth/auth.store';
import { methodsAsked } from '../../core/auth/reauthentication';
import { passwordRefusal } from './proof-failure';
import { ProviderProofsComponent } from './provider-proofs.component';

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
  change: () => Promise<void>;
}

/**
 * A yes or no before a sensitive change, which asks who this is in the same dialog when the last
 * sign-in is too old. It makes the change itself, and closes with `true` once that is done.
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
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SensitiveConfirmDialog {
  protected readonly data = inject<SensitiveConfirmDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly auth = inject(AuthStore);
  private readonly i18n = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  protected readonly asksPassword = signal(this.data.hasPassword && !this.auth.isRecent());
  /** The outside accounts to prove it with, once the server asked and there is no password. */
  protected readonly outside = signal<readonly SignInMethod[]>([]);
  protected readonly password = signal('');
  /** What the server refused in the password, under it until the next try. */
  protected readonly refusal = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected async submit(): Promise<void> {
    if (this.busy() || (this.asksPassword() && !this.password())) {
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      if (this.asksPassword() && !(await this.prove())) {
        return;
      }
      await this.data.change();
      this.ref.close(true);
    } catch (error) {
      const methods = methodsAsked(error);
      if (methods) {
        this.asksPassword.set(methods.includes('password'));
        this.outside.set(this.asksPassword() ? [] : methods);
      } else {
        this.toasts.show(this.data.failed, 'error');
      }
    } finally {
      this.busy.set(false);
    }
  }

  private async prove(): Promise<boolean> {
    try {
      await this.auth.reauthenticate({ password: this.password() });
      // Proven for a while: a change that then fails is tried again without typing it once more.
      this.asksPassword.set(false);
      return true;
    } catch (error) {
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
