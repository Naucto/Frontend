import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { authControllerChangePassword } from '@naucto/api-client';
import {
  ButtonDirective,
  DialogShellComponent,
  FieldComponent,
  InputDirective,
  ToastService,
} from '@naucto/ui';

import { ApiError, unwrap, violationsOf } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { replaceSession } from '../../core/auth/session-renewal';
import { ProviderProofsComponent } from '../../shared/auth/provider-proofs.component';
import { SensitiveQuestion } from '../../shared/auth/sensitive-question';
import { injectPasswordPolicy, passwordHint } from '../../shared/queries/user.queries';

export interface ChangePasswordDialogData {
  /** An account that signs in only through an outside provider has none to change. */
  hasPassword: boolean;
}

/**
 * Change the account's password, or set one on an account that has none. When the last sign-in is
 * too old it asks who this is first: the current password, or the outside account that stands for
 * it. The dialog stays open on
 * a refusal, with what was typed, and says under the field what the server refused; anything else
 * is a toast. It closes with `true` once the password is changed.
 */
@Component({
  selector: 'nc-change-password-dialog',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    DialogShellComponent,
    FieldComponent,
    InputDirective,
    ProviderProofsComponent,
  ],
  templateUrl: './change-password.dialog.html',
  providers: [SensitiveQuestion],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ChangePasswordDialog {
  protected readonly data = inject<ChangePasswordDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly auth = inject(AuthStore);
  private readonly i18n = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly policy = injectPasswordPolicy(() => true);

  protected readonly question = inject(SensitiveQuestion);
  protected readonly current = signal('');
  protected readonly next = signal('');
  protected readonly busy = signal(false);
  protected readonly currentError = signal('');
  protected readonly nextError = signal('');
  private readonly currentInput = viewChild<ElementRef<HTMLInputElement>>('currentInput');
  private readonly nextInput = viewChild<ElementRef<HTMLInputElement>>('nextInput');

  protected readonly policyHint = computed(() => passwordHint(this.policy.data(), this.i18n));
  protected readonly canSubmit = computed(
    () => !this.busy() && !!this.next() && (!this.question.asksPassword() || !!this.current()),
  );

  constructor() {
    this.question.begin(this.data.hasPassword);
  }

  protected async submit(): Promise<void> {
    if (!this.canSubmit()) {
      return;
    }
    this.busy.set(true);
    this.currentError.set('');
    this.nextError.set('');
    try {
      await this.question.act(async (signal) => {
        const session = unwrap(
          await authControllerChangePassword({
            body: {
              ...(this.question.asksPassword() ? { currentPassword: this.current() } : {}),
              newPassword: this.next(),
            },
            credentials: 'include',
            fetch: replaceSession,
            signal,
          }),
        );
        // A password change ends every session, this one with them, and opens the next. A backend
        // from before that says nothing of it and leaves this one alone.
        if (session.access_token) {
          this.auth.takeSession(session);
        }
        this.ref.close(true);
      });
    } catch (error) {
      this.explain(error);
    } finally {
      this.busy.set(false);
    }
  }

  /**
   * An expired token is refreshed and the change sent again before this answer is read
   * (`api-client.provider.ts`), so a 401 on a session still signed in is the current password
   * refused. One that ended the session is not: the app-wide prompt says so and offers to sign in
   * again, and this dialog steps aside for it.
   */
  private explain(error: unknown): void {
    if (this.question.raisedBy(error, this.currentInput)) {
      return;
    }
    if (!this.auth.isAuthenticated()) {
      this.ref.close();
      return;
    }
    if (error instanceof ApiError && error.status === 401 && this.question.asksPassword()) {
      this.currentError.set(this.i18n.translate('settings.passwordWrong'));
      // The focus is where the error is, not on the field typed last.
      this.currentInput()?.nativeElement.focus();
      return;
    }
    for (const violation of violationsOf(error)) {
      const key = `auth.errors.${violation.code}`;
      const said = this.i18n.translate(key);
      if (violation.field === 'newPassword' && said !== key) {
        this.nextError.set(said);
        this.nextInput()?.nativeElement.focus();
        return;
      }
    }
    this.toasts.show(this.i18n.translate('settings.passwordFailed'), 'error');
    this.question.keepFocus(this.nextInput);
  }
}
