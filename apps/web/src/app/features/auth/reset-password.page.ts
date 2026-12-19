import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  ButtonDirective,
  FieldComponent,
  InputDirective,
  LogoComponent,
  ToastService,
} from '@naucto/ui';

import { ApiError, violationsOf } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { injectPasswordPolicy, passwordHint } from '../../shared/queries/user.queries';

/**
 * Where the password reset link lands: a new password, which ends every other session and signs
 * this one in.
 */
@Component({
  selector: 'nc-reset-password-page',
  imports: [
    TranslocoDirective,
    FormsModule,
    ButtonDirective,
    FieldComponent,
    InputDirective,
    LogoComponent,
    RouterLink,
  ],
  templateUrl: './reset-password.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ResetPasswordPage implements OnInit {
  readonly token = input<string>();
  private readonly auth = inject(AuthStore);
  private readonly router = inject(Router);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(TranslocoService);
  protected readonly busy = signal(false);
  protected readonly expired = signal(false);
  /** What the server refused in the password, under the field until the next try. */
  protected readonly passwordError = signal('');
  protected readonly policy = injectPasswordPolicy(() => !!this.token());
  protected password = '';

  ngOnInit(): void {
    if (!this.token()) {
      this.expired.set(true);
    }
  }

  protected passwordHint(): string {
    return passwordHint(this.policy.data(), this.i18n);
  }

  protected async submit(): Promise<void> {
    const token = this.token();
    if (!token) {
      return;
    }
    this.busy.set(true);
    this.passwordError.set('');
    try {
      await this.auth.resetPassword(token, this.password);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'INVALID_EMAIL_TOKEN') {
        this.expired.set(true);
      } else {
        this.explain(err);
      }
      return;
    } finally {
      this.busy.set(false);
    }
    this.toasts.show(this.i18n.translate('auth.reset.done'), 'success');
    // Replaces this entry, so going back never shows a form for a spent token.
    await this.router.navigateByUrl('/hub', { replaceUrl: true });
  }

  /**
   * One password can break both rules (a short one of a single kind), so every rule the server
   * names is said, then the policy, since the error takes the hint's place. Anything else can be
   * tried again.
   */
  private explain(err: unknown): void {
    const said = violationsOf(err)
      .filter((violation) => violation.field === 'newPassword')
      .map((violation) => {
        const key = `auth.errors.${violation.code}`;
        const text = this.i18n.translate(key);
        return text === key ? '' : text;
      })
      .filter((text) => text !== '');
    if (said.length > 0) {
      this.passwordError.set([...said, this.passwordHint()].filter(Boolean).join(' '));
      return;
    }
    this.toasts.show(this.i18n.translate('auth.reset.failed'), 'error');
  }
}
