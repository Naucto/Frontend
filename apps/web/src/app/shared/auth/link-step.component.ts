import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  Injector,
  input,
  model,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { type AccountLinkRequiredDto, type ProofDto } from '@naucto/api-client';
import {
  ArrowLinkDirective,
  BrandMarkComponent,
  ButtonDirective,
  FieldComponent,
  IconComponent,
  InputDirective,
  LogoComponent,
  ToastService,
} from '@naucto/ui';

import { answeredWithin } from '../../core/api/answered-within';
import { ApiError } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { type OutsideProof } from '../../core/auth/oauth/oauth-provider';
import { passwordRefusal } from './proof-failure';
import { ProviderProofsComponent } from './provider-proofs.component';

/** The room beside the Naucto mark: a logo takes the largest whole scale of its grid that fits. */
const LOGO_HEIGHT = 66;
/** How long making the link may go unanswered, which is how long the step holds the person. */
const ANSWER_MS = 30_000;

/**
 * The step between an outside account and the Naucto account that already has its address: the
 * person proves the second one, with the ways in it really has, and the two are linked for good.
 */
@Component({
  selector: 'nc-link-step',
  imports: [
    TranslocoDirective,
    ArrowLinkDirective,
    BrandMarkComponent,
    ButtonDirective,
    FieldComponent,
    IconComponent,
    InputDirective,
    LogoComponent,
    ProviderProofsComponent,
  ],
  templateUrl: './link-step.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkStepComponent {
  readonly request = input.required<AccountLinkRequiredDto>();
  readonly done = input.required<boolean>();
  /** Off where the host titles the step itself, as a dialog does. */
  readonly titled = input(true);
  /** The account is proven, linked and signed in. */
  readonly linked = output();
  /** The person read so, and goes on. */
  readonly finished = output();
  readonly passwordWanted = output();
  /** Proven, and turned down for something the form answers: an address never confirmed. */
  readonly refused = output<unknown>();
  /** Back to the sign-in form: asked for, or because the step was open too long to be answered. */
  readonly left = output();

  private readonly auth = inject(AuthStore);
  private readonly oauth = inject(OAuthService);
  private readonly i18n = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private readonly injector = inject(Injector);
  private readonly start = viewChild<ElementRef<HTMLElement>>('start');
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  protected readonly provider = computed(() => this.oauth.provider(this.request().provider));
  protected readonly logo = computed(() => this.provider().largeMark ?? this.provider().mark);
  protected readonly logoSize = computed(() => {
    const [, cells] = this.logo().grid;
    return Math.floor(LOGO_HEIGHT / cells) * cells;
  });
  protected readonly hasPassword = computed(() => this.request().methods.includes('password'));
  protected readonly hasOutside = computed(() =>
    this.request().methods.some((method) => method !== 'password'),
  );
  protected readonly password = signal('');
  /** What the server refused in the password, under it until the next try. */
  protected readonly refusal = signal<string | null>(null);
  /** The link is being made: nothing leaves the step, or the dialog it stands in, meanwhile. */
  readonly busy = model(false);

  constructor() {
    this.focusStart();
  }

  /** The control that led here is gone with its focus: reading goes on from the top of the step. */
  private focusStart(): void {
    afterNextRender(() => this.start()?.nativeElement.focus(), { injector: this.injector });
  }

  /**
   * One proof at a time. Given up on, the link may be made all the same: the next try is then told
   * the step is over, and signing in with the outside account goes straight through.
   */
  private async complete(proof: ProofDto): Promise<void> {
    this.busy.set(true);
    try {
      await answeredWithin(ANSWER_MS, (limit) =>
        this.auth.completePendingLink(this.request().pendingLink, proof, limit),
      );
    } catch (error) {
      switch (error instanceof ApiError ? error.code : undefined) {
        case 'PENDING_LINK_EXPIRED':
          this.toasts.show(
            this.i18n.translate('auth.link.expired', { provider: this.provider().label }),
            'error',
          );
          this.left.emit();
          return;
        case 'EMAIL_NOT_VERIFIED':
          this.refused.emit(error);
          return;
        case 'ACCOUNT_SUSPENDED':
          this.toasts.show(this.i18n.translate('moderation.suspended.blocked'), 'warning');
          return;
        default:
          throw error;
      }
    } finally {
      this.busy.set(false);
    }
    this.linked.emit();
    this.focusStart();
  }

  protected readonly completeWith = (proof: OutsideProof): Promise<void> => this.complete(proof);

  protected async submit(): Promise<void> {
    if (this.busy()) {
      return;
    }
    if (!this.password()) {
      this.field()?.nativeElement.focus();
      return;
    }
    this.refusal.set(null);
    try {
      await this.complete({ password: this.password() });
    } catch (error) {
      this.refusal.set(passwordRefusal(error));
      if (this.refusal()) {
        this.field()?.nativeElement.focus();
      } else {
        this.toasts.show(this.i18n.translate('auth.proof.failed'), 'error');
      }
    }
  }
}
