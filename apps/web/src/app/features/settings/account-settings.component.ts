import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  linkedSignal,
  signal,
  type WritableSignal,
} from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  type SessionJoinPolicy,
  userControllerUpdateMe,
  userControllerUpdateMyProfile,
} from '@naucto/api-client';
import {
  ButtonDirective,
  DialogService,
  InputDirective,
  SegmentedComponent,
  SettingRowComponent,
  SettingsGroupComponent,
  ToastService,
  ToggleComponent,
} from '@naucto/ui';
import { injectMutation, QueryClient } from '@tanstack/angular-query-experimental';

import { ApiError, unwrap } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { ThemeService } from '../../core/theme/theme.service';
import { ConfirmYou } from '../../shared/auth/confirm-you.service';
import { qk } from '../../shared/queries/query-keys';
import { injectMe } from '../../shared/queries/user.queries';
import { DeleteAccountDialog, type DeleteAccountDialogData } from './delete-account.dialog';
import { SignInSettingsComponent } from './sign-in-settings.component';

const POLICIES: SessionJoinPolicy[] = ['ANYONE', 'FRIENDS', 'CODE_ONLY'];

/**
 * ACCOUNT tab: identity, reach and destruction, one row per setting, saved as you leave the field.
 */
@Component({
  selector: 'nc-account-settings',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    InputDirective,
    SegmentedComponent,
    SettingRowComponent,
    SettingsGroupComponent,
    SignInSettingsComponent,
    ToggleComponent,
  ],
  templateUrl: './account-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountSettingsComponent {
  private readonly auth = inject(AuthStore);
  private readonly qc = inject(QueryClient);
  private readonly toasts = inject(ToastService);
  private readonly dialogs = inject(DialogService);
  private readonly router = inject(Router);
  protected readonly theme = inject(ThemeService);
  private readonly transloco = inject(TranslocoService);
  private readonly confirmYou = inject(ConfirmYou);
  /**
   * Linked, not a plain signal: the profile arrives after the silent refresh at boot. Falls back to
   * the username, as every other surface does when no nickname is set.
   */
  protected readonly nickname = linkedSignal(
    () => this.auth.user()?.nickname ?? this.auth.user()?.username ?? '',
  );
  protected readonly handle = linkedSignal(() => this.auth.user()?.username ?? '');
  /** The handle stands as typed and is not saved: the person backed out of saying who they are. */
  protected readonly handleUnsaved = signal(false);
  protected readonly saving = signal(false);
  protected readonly themes = computed(() =>
    (['dark', 'light', 'system'] as const).map((value) => ({
      value,
      label: this.transloco.translate(`settings.themes.${value}`),
    })),
  );
  protected readonly me = injectMe();
  protected readonly policies = computed(() =>
    POLICIES.map((value) => ({
      value,
      label: this.transloco.translate(`settings.policies.${value}`),
    })),
  );

  protected readonly emailNotifications = linkedSignal(
    () => this.me.data()?.emailNotifications ?? false,
  );
  protected readonly policy = linkedSignal(() => this.me.data()?.sessionJoinPolicy ?? 'ANYONE');

  private readonly update = injectMutation(() => ({
    mutationFn: async (body: {
      sessionJoinPolicy?: SessionJoinPolicy;
      emailNotifications?: boolean;
    }) => unwrap(await userControllerUpdateMe({ body })),
    onSuccess: () => this.qc.invalidateQueries({ queryKey: qk.me() }),
    onError: () => {
      this.emailNotifications.set(this.me.data()?.emailNotifications ?? false);
      this.policy.set(this.me.data()?.sessionJoinPolicy ?? 'ANYONE');
      this.toasts.show(this.transloco.translate('settings.saveFailed'), 'error');
    },
  }));

  protected setTheme(value: string | undefined): void {
    if (value === 'dark' || value === 'light' || value === 'system') {
      this.theme.theme.set(value);
    }
  }

  protected setPolicy(value: string | undefined): void {
    if (POLICIES.includes(value as SessionJoinPolicy)) {
      this.update.mutate({ sessionJoinPolicy: value as SessionJoinPolicy });
    }
  }

  protected setEmailNotifications(value: boolean): void {
    this.update.mutate({ emailNotifications: value });
  }

  protected confirmDelete(): void {
    this.dialogs
      .open<DeleteAccountDialog, DeleteAccountDialogData, boolean>(DeleteAccountDialog, {
        data: { hasPassword: this.me.data()?.hasPassword ?? false },
        ariaLabel: this.transloco.translate('settings.deleteConfirmTitle'),
      })
      .closed.subscribe((deleted) => {
        if (deleted) {
          void this.auth.logout().then(() => this.router.navigateByUrl('/hub'));
        }
      });
  }

  /**
   * Rolled back on refusal rather than left as typed: a name on screen that answers to nobody —
   * or belongs to someone else, for the handle — is worse than the one that was there before.
   * Resolves whether the field is settled, which it is not when the person backed out of saying
   * who they are: what they typed then stays, to be saved later.
   */
  private async saveField(
    input: HTMLInputElement,
    field: 'nickname' | 'username',
    current: WritableSignal<string>,
  ): Promise<boolean> {
    const value = input.value.trim();
    if (!value || value === current() || this.saving()) {
      return true;
    }
    try {
      const saved = await this.confirmYou.send(async () => {
        this.saving.set(true);
        try {
          unwrap(
            await userControllerUpdateMyProfile({
              body: field === 'nickname' ? { nickname: value } : { username: value },
            }),
          );
        } finally {
          this.saving.set(false);
        }
      });
      if (!saved) {
        return false;
      }
      await this.auth.refreshProfile();
      current.set(value);
      this.toasts.show(this.transloco.translate('settings.saved'), 'success');
    } catch (error) {
      input.value = current();
      this.toasts.show(
        field === 'username' && error instanceof ApiError && error.status === 409
          ? this.transloco.translate('settings.handleTaken')
          : this.transloco.translate('settings.saveFailed'),
        'error',
      );
    }
    return true;
  }

  protected save(input: HTMLInputElement): void {
    void this.saveField(input, 'nickname', this.nickname);
  }

  protected async saveHandle(input: HTMLInputElement): Promise<void> {
    if (this.saving()) {
      return;
    }
    this.handleUnsaved.set(!(await this.saveField(input, 'username', this.handle)));
    if (this.handleUnsaved()) {
      // The field was down while its first try was out, so the question had nowhere to return to.
      input.focus();
    }
  }
}
