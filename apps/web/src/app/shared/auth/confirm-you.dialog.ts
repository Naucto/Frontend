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
import { passwordRefusal } from './proof-failure';
import { ProviderProofsComponent } from './provider-proofs.component';

export interface ConfirmYouDialogData {
  methods: readonly SignInMethod[];
}

/**
 * Who you are, asked again before a change that has no dialog of its own. Closes with `true` once
 * the server took the proof.
 */
@Component({
  selector: 'nc-confirm-you-dialog',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    DialogShellComponent,
    FieldComponent,
    InputDirective,
    ProviderProofsComponent,
  ],
  templateUrl: './confirm-you.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConfirmYouDialog {
  protected readonly methods = inject<ConfirmYouDialogData>(DIALOG_DATA).methods;
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly auth = inject(AuthStore);
  private readonly i18n = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  protected readonly asksPassword = this.methods.includes('password');
  protected readonly password = signal('');
  /** What the server refused in the password, under it until the next try. */
  protected readonly refusal = signal<string | null>(null);
  protected readonly busy = signal(false);

  protected async submit(): Promise<void> {
    if (this.busy()) {
      return;
    }
    if (!this.password()) {
      this.field()?.nativeElement.focus();
      return;
    }
    this.busy.set(true);
    this.refusal.set(null);
    try {
      await this.auth.reauthenticate({ password: this.password() });
      this.ref.close(true);
    } catch (error) {
      this.refusal.set(passwordRefusal(error));
      if (this.refusal()) {
        this.field()?.nativeElement.focus();
      } else {
        this.toasts.show(this.i18n.translate('auth.proof.failed'), 'error');
      }
    } finally {
      this.busy.set(false);
    }
  }
}
