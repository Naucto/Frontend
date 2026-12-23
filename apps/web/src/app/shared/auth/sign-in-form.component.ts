import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  type ElementRef,
  inject,
  Injector,
  input,
  model,
  type OnInit,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { type AccountLinkRequiredDto, type UnconfirmedSignInDto } from '@naucto/api-client';
import {
  ArrowLinkDirective,
  BrandMarkComponent,
  ButtonDirective,
  FieldComponent,
  InputDirective,
  ToastService,
} from '@naucto/ui';

import { ApiError, violationsOf } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { type OAuthProviderFlow } from '../../core/auth/oauth/oauth-provider';
import { injectPasswordPolicy, passwordHint } from '../queries/user.queries';
import { LinkStepComponent } from './link-step.component';
import { outsideRefusal } from './proof-failure';

/**
 * How long the resend button stays down after a link is mailed. It mirrors the backend's
 * `EMAIL_TOKEN_COOLDOWN_MS`, which answers 204 without mailing anything before then: change both
 * together.
 */
export const RESEND_COOLDOWN_SECONDS = 60;

type InboxReason = 'registered' | 'unverified' | 'reset';

/**
 * What the form is doing; its host titles itself after it. `setPassword` is `forgot` for somebody
 * who never had one to forget.
 */
export type SignInMode =
  'login' | 'register' | 'forgot' | 'setPassword' | 'inbox' | 'link' | 'linked';

/**
 * The credentials half of signing in, without an opinion about where you end up.
 *
 * It lives in shared rather than beside the page because the editor has to be able to ask for a
 * sign-in over what it is already doing, and nothing in shared may reach into features.
 */
@Component({
  selector: 'nc-sign-in-form',
  imports: [
    FormsModule,
    TranslocoDirective,
    ArrowLinkDirective,
    BrandMarkComponent,
    ButtonDirective,
    FieldComponent,
    InputDirective,
    LinkStepComponent,
  ],
  templateUrl: './sign-in-form.component.html',
  host: { '(window:pageshow)': 'onPageShow($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignInFormComponent implements OnInit {
  /** Where a provider that leaves the page should bring the reader back to. */
  readonly next = input<string>();
  /** Off where the host titles every mode, as a dialog does: the step that links two accounts then
   * leaves out the title it draws under their logos. */
  readonly titled = input(true);
  /** Every provider in a window of its own: the page holds what leaving it would lose. */
  readonly staying = input(false);
  readonly succeeded = output();

  private readonly auth = inject(AuthStore);
  private readonly oauthService = inject(OAuthService);
  private readonly i18n = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly gone = new AbortController();
  private readonly emailInput = viewChild<ElementRef<HTMLInputElement>>('emailInput');

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      clearInterval(this.resendTimer);
      this.gone.abort();
    });
  }

  /** A provider the server registered no client with is drawn, but down: it says what is missing. */
  protected readonly providers = computed(() =>
    this.oauthService
      .providers()
      .map((flow) => ({ flow, configured: this.oauthService.isConfigured(flow.id) })),
  );
  readonly mode = model<SignInMode>('login');
  /** What the server asks before an outside account opens the Naucto account with its address. */
  readonly link = model<AccountLinkRequiredDto | null>(null);
  /** Two accounts are being linked, which leaving would not stop: a host holds its ways out. */
  readonly linking = model(false);
  /** Whether the form only asks where to mail a link that sets a password. */
  protected readonly addressOnly = computed(
    () => this.mode() === 'forgot' || this.mode() === 'setPassword',
  );
  /** Why the form now waits on a mailed link, which decides what it says and whether it resends. */
  protected readonly inboxReason = signal<InboxReason>('registered');
  /** The address the last link went to, kept apart from the field the reader may edit. */
  protected readonly sentTo = signal('');
  protected readonly busy = signal(false);
  /** Seconds before the resend button comes back; 0 when it is up. */
  protected readonly resendIn = signal(0);
  private resendTimer: ReturnType<typeof setInterval> | undefined;
  protected readonly policy = injectPasswordPolicy(() => this.mode() === 'register');
  protected email = '';
  protected password = '';
  protected username = '';

  /** A provider that left the page may have come back with something to answer. */
  ngOnInit(): void {
    this.answer(this.oauthService.takeRefusal());
  }

  /** The rule as the API states it, so this form never keeps a second copy of the numbers. */
  protected passwordHint(): string {
    return passwordHint(this.policy.data(), this.i18n);
  }

  protected register(): void {
    // The policy is asked for on the way in rather than at boot: signing in is the common path and
    // needs none of it.
    this.mode.set('register');
  }

  protected forgot(): void {
    this.mode.set('forgot');
  }

  protected async submit(): Promise<void> {
    this.busy.set(true);
    try {
      switch (this.mode()) {
        case 'register':
          this.awaitLink(
            'registered',
            await this.auth.register({
              email: this.email,
              password: this.password,
              username: this.username,
            }),
          );
          return;
        case 'forgot':
        case 'setPassword':
          await this.auth.forgotPassword(this.email);
          this.awaitLink('reset', this.email);
          return;
        default:
          await this.auth.loginWithPassword(this.email, this.password);
          this.succeeded.emit();
      }
    } catch (err) {
      if (!this.answer(err)) {
        this.toasts.show(this.explain(err), 'error');
      }
    } finally {
      this.busy.set(false);
    }
  }

  /** Goes on with a refusal the person can answer; false for any other failure. */
  protected answer(refusal: unknown): boolean {
    if (!(refusal instanceof ApiError)) {
      return false;
    }
    if (refusal.code === 'ACCOUNT_LINK_REQUIRED') {
      this.link.set(refusal.body as AccountLinkRequiredDto);
      this.mode.set('link');
      return true;
    }
    if (refusal.code === 'EMAIL_NOT_VERIFIED') {
      // A provider names the address, and says whether signing in just created the account.
      const { email = this.email, mailed } = refusal.body as Partial<UnconfirmedSignInDto>;
      this.link.set(null);
      this.awaitLink(mailed ? 'registered' : 'unverified', email);
      return true;
    }
    return false;
  }

  /** Mails the confirmation link again; the server sends at most one a minute. */
  protected async resend(): Promise<void> {
    this.busy.set(true);
    try {
      await this.auth.resendVerification(this.sentTo());
      this.startResendCooldown();
      this.toasts.show(this.i18n.translate('auth.inbox.resent'), 'success');
    } catch {
      this.toasts.show(this.i18n.translate('auth.inbox.resendFailed'), 'error');
    } finally {
      this.busy.set(false);
    }
  }

  /** What was pressed went with what it stood in: the form is taken up from its address. */
  private focusEmail(): void {
    afterNextRender(() => this.emailInput()?.nativeElement.focus(), { injector: this.injector });
  }

  /** From the step, the address is known; the link it asked for is not carried over. */
  protected choosePassword(): void {
    const link = this.link();
    this.email = link?.email ?? '';
    this.mode.set(link?.methods.includes('password') ? 'forgot' : 'setPassword');
    this.link.set(null);
    this.focusEmail();
  }

  protected backToSignIn(): void {
    this.password = '';
    this.link.set(null);
    this.mode.set('login');
    this.focusEmail();
  }

  private awaitLink(reason: InboxReason, email: string): void {
    this.inboxReason.set(reason);
    this.sentTo.set(email);
    this.mode.set('inbox');
    // The one case where a confirmation has just left: a refused sign-in mails nothing, and a reset
    // is another mail, which the server counts apart.
    if (reason === 'registered') {
      this.startResendCooldown();
    }
  }

  private startResendCooldown(): void {
    clearInterval(this.resendTimer);
    this.resendIn.set(RESEND_COOLDOWN_SECONDS);
    this.resendTimer = setInterval(() => {
      this.resendIn.update((seconds) => seconds - 1);
      if (this.resendIn() <= 0) {
        clearInterval(this.resendTimer);
      }
    }, 1000);
  }

  /**
   * What went wrong, in this app's words where it knows the rule and the server's where it does
   * not. A code the catalogue has no entry for would otherwise render as its own key.
   */
  private explain(err: unknown): string {
    for (const violation of violationsOf(err)) {
      const key = `auth.errors.${violation.code}`;
      const said = this.i18n.translate(key);
      if (said !== key) {
        return said;
      }
    }
    if (err instanceof ApiError && err.message) {
      return err.message;
    }
    switch (this.mode()) {
      case 'register':
        return this.i18n.translate('auth.registerFailed');
      case 'forgot':
      case 'setPassword':
        return this.i18n.translate('auth.forgot.failed');
      default:
        return this.i18n.translate('auth.failed');
    }
  }

  protected async oauth(provider: OAuthProviderFlow): Promise<void> {
    this.busy.set(true);
    let leftPage = false;
    try {
      leftPage =
        (await this.oauthService.start(
          provider.id,
          this.next() ?? '/hub',
          this.staying() ? this.gone.signal : undefined,
        )) === 'left-page';
      if (!leftPage) {
        this.succeeded.emit();
      }
    } catch (err) {
      if (!this.answer(err)) {
        const said = this.staying() ? outsideRefusal(err) : 'auth.oauthFailed';
        if (said) {
          this.toasts.show(this.i18n.translate(said, { provider: provider.label }), 'error');
        }
      }
    } finally {
      // A page on its way out keeps its buttons down; every other ending gives them back.
      if (!leftPage) {
        this.busy.set(false);
      }
    }
  }

  /**
   * The back button on a provider's page restores this one from the browser's cache as it was
   * left: buttons down, and a state in sessionStorage that no callback will ever answer.
   */
  protected onPageShow(event: PageTransitionEvent): void {
    if (!event.persisted) {
      return;
    }
    this.busy.set(false);
    this.oauthService.abandon();
  }
}
