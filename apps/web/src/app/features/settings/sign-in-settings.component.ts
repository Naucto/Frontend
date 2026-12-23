import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  type LinkedAccountDto,
  linkedAccountsControllerLink,
  linkedAccountsControllerList,
  linkedAccountsControllerUnlink,
} from '@naucto/api-client';
import {
  BrandMarkComponent,
  ButtonDirective,
  DialogService,
  ErrorStateComponent,
  IconComponent,
  SettingRowComponent,
  SettingsGroupComponent,
  SkeletonComponent,
  ToastService,
} from '@naucto/ui';
import { injectQuery, QueryClient } from '@tanstack/angular-query-experimental';

import { isUnanswered } from '../../core/api/answered-within';
import { ApiError, unwrap } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { type OAuthProviderFlow } from '../../core/auth/oauth/oauth-provider';
import { ConfirmYou } from '../../shared/auth/confirm-you.service';
import { outsideRefusal } from '../../shared/auth/proof-failure';
import {
  SensitiveConfirmDialog,
  type SensitiveConfirmDialogData,
} from '../../shared/auth/sensitive-confirm.dialog';
import { GoodStandingAction } from '../../shared/moderation/good-standing-action';
import { qk } from '../../shared/queries/query-keys';
import { ChangePasswordDialog, type ChangePasswordDialogData } from './change-password.dialog';
import { LinkedElsewhereDialog, type LinkedElsewhereDialogData } from './linked-elsewhere.dialog';

/** An account linked with a provider, or the provider with none yet. */
interface ProviderRow {
  flow: OAuthProviderFlow;
  /** Whether this server can send anybody to the provider. */
  configured: boolean;
  link: LinkedAccountDto | null;
  /** The last row of its provider, which carries what links one more. */
  last: boolean;
}

/** The ways of signing in to the account, a row each: the password and every linked account. */
@Component({
  selector: 'nc-sign-in-settings',
  imports: [
    TranslocoDirective,
    BrandMarkComponent,
    ButtonDirective,
    ErrorStateComponent,
    IconComponent,
    SettingRowComponent,
    SettingsGroupComponent,
    SkeletonComponent,
  ],
  templateUrl: './sign-in-settings.component.html',
  host: { class: 'block min-w-0' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignInSettingsComponent {
  readonly hasPassword = input.required<boolean>();

  private readonly qc = inject(QueryClient);
  private readonly dialogs = inject(DialogService);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(TranslocoService);
  private readonly oauth = inject(OAuthService);
  private readonly confirmYou = inject(ConfirmYou);
  private readonly standing = inject(GoodStandingAction);
  protected readonly user = inject(AuthStore).user;

  protected readonly links = injectQuery(() => ({
    queryKey: qk.signInLinks(),
    queryFn: async () => unwrap(await linkedAccountsControllerList()),
    retry: false,
  }));
  protected readonly linking = signal(false);
  protected readonly providers = this.oauth.providers();
  /** Aborted once these settings are left, with the provider's window that would link for nobody. */
  private readonly left = new AbortController();
  protected readonly rows = computed<ProviderRow[]>(() => {
    const held = this.links.data()?.links;
    return held
      ? this.oauth.providers().flatMap((flow) => {
          const links = held.filter((link) => link.provider === flow.id);
          return (links.length > 0 ? links : [null]).map((link, index, all) => ({
            flow,
            configured: this.oauth.isConfigured(flow.id),
            link,
            last: index === all.length - 1,
          }));
        })
      : [];
  });
  /** The provider of the one linked account that cannot go, since nothing else opens this one. */
  protected readonly onlyWayIn = computed(() => {
    const data = this.links.data();
    const only = data?.links.length === 1 && !data.canUnlink ? data.links[0] : undefined;
    return only ? this.oauth.provider(only.provider).label : null;
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.left.abort();
    });
  }

  private reload(): void {
    void this.qc.invalidateQueries({ queryKey: qk.signInLinks() });
    void this.qc.invalidateQueries({ queryKey: qk.me() });
  }

  protected changePassword(): void {
    const hasPassword = this.hasPassword();
    this.dialogs
      .open<ChangePasswordDialog, ChangePasswordDialogData, boolean>(ChangePasswordDialog, {
        data: { hasPassword },
        width: '436px',
        ariaLabel: this.i18n.translate(
          hasPassword ? 'settings.changePasswordTitle' : 'settings.setPasswordTitle',
        ),
      })
      .closed.subscribe((changed) => {
        if (!changed) {
          return;
        }
        this.toasts.show(
          this.i18n.translate(hasPassword ? 'settings.passwordChanged' : 'settings.passwordSet'),
          'success',
        );
        // An account that had none has one now, which its other rows and Delete read.
        this.reload();
      });
  }

  protected link(flow: OAuthProviderFlow): void {
    this.standing.run(() => {
      void this.addLink(flow);
    });
  }

  /**
   * The provider's window comes before the question the server may ask: a browser opens one on a
   * press only, and answering that question would use the press up.
   */
  private async addLink(flow: OAuthProviderFlow): Promise<void> {
    const provider = flow.label;
    this.linking.set(true);
    try {
      const proof = await this.oauth.prove(flow.id, this.left.signal);
      const linked = await this.confirmYou.send(async (signal) => {
        unwrap(await linkedAccountsControllerLink({ body: proof, signal }));
      });
      if (linked) {
        this.toasts.show(this.i18n.translate('settings.signIn.linked', { provider }), 'success');
        this.reload();
      }
    } catch (error) {
      if (error instanceof ApiError && error.code === 'LINKED_ELSEWHERE') {
        this.dialogs.open<LinkedElsewhereDialog, LinkedElsewhereDialogData>(LinkedElsewhereDialog, {
          data: { provider },
          ariaLabel: this.i18n.translate('settings.signIn.elsewhereTitle'),
        });
        return;
      }
      if (error instanceof ApiError && error.code === 'ACCOUNT_SUSPENDED') {
        this.toasts.show(this.i18n.translate('moderation.suspended.blocked'), 'warning');
        return;
      }
      // Nothing was to be proven of this account: refused, the sign-in itself did not go through.
      const said =
        error instanceof ApiError && error.code === 'PROOF_REFUSED'
          ? 'auth.oauthFailed'
          : outsideRefusal(error);
      if (said) {
        this.toasts.show(this.i18n.translate(said, { provider }), 'error');
      }
      if (isUnanswered(error)) {
        // Linked or not: the rows say which.
        this.reload();
      }
    } finally {
      this.linking.set(false);
    }
  }

  protected unlink(flow: OAuthProviderFlow, link: LinkedAccountDto): void {
    const provider = flow.label;
    const title = this.i18n.translate('settings.signIn.unlinkTitle', { provider });
    this.dialogs
      .open<SensitiveConfirmDialog, SensitiveConfirmDialogData, boolean>(SensitiveConfirmDialog, {
        data: {
          title,
          message: this.whatStays(link),
          confirmLabel: this.i18n.translate('settings.signIn.unlink'),
          failed: this.i18n.translate('settings.signIn.unlinkFailed', { provider }),
          hasPassword: this.hasPassword(),
          change: (limit) => this.removeLink(flow, link, limit),
        },
        ariaLabel: title,
      })
      .closed.subscribe((unlinked) => {
        if (unlinked) {
          this.toasts.show(
            this.i18n.translate('settings.signIn.unlinked', { provider }),
            'success',
          );
        }
        // Refused, the rows here are behind what the server holds.
        this.reload();
      });
  }

  /** Resolves false when it turned out to be the last way in, which trying again does not change. */
  private async removeLink(
    flow: OAuthProviderFlow,
    link: LinkedAccountDto,
    signal: AbortSignal,
  ): Promise<boolean> {
    try {
      unwrap(await linkedAccountsControllerUnlink({ path: { id: link.id }, signal }));
      return true;
    } catch (error) {
      if (error instanceof ApiError && error.code === 'LAST_SIGN_IN_METHOD') {
        this.toasts.show(
          this.i18n.translate('settings.signIn.onlyWayIn', { provider: flow.label }),
          'warning',
        );
        return false;
      }
      // Unlinked from another tab meanwhile, which is what was asked for.
      if (error instanceof ApiError && error.status === 404) {
        return true;
      }
      throw error;
    }
  }

  /** The other ways in, and which account goes when the provider has more than one. */
  private whatStays(leaving: LinkedAccountDto): string[] {
    const others = (this.links.data()?.links ?? []).filter((link) => link.id !== leaving.id);
    const names = others.map((link) =>
      link.provider === leaving.provider ? link.label : this.oauth.provider(link.provider).label,
    );
    const ways = new Intl.ListFormat(this.i18n.getActiveLang(), { type: 'disjunction' }).format([
      ...(this.hasPassword() ? [this.i18n.translate('settings.signIn.yourPassword')] : []),
      ...new Set(names),
    ]);
    return others.some((link) => link.provider === leaving.provider)
      ? [
          this.i18n.translate('settings.signIn.stops', { account: leaving.label }),
          this.i18n.translate('settings.signIn.stillUse', { ways }),
        ]
      : [this.i18n.translate('settings.signIn.stillWith', { ways })];
  }
}
