import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  type AiGrantDto,
  aiGrantsControllerGrants,
  aiGrantsControllerRevoke,
} from '@naucto/api-client';
import {
  ButtonDirective,
  DialogService,
  NoticeComponent,
  SettingRowComponent,
  SettingsGroupComponent,
  ToastService,
} from '@naucto/ui';
import { injectMutation, injectQuery, QueryClient } from '@tanstack/angular-query-experimental';

import { unwrap } from '../../core/api/api-errors';
import { qk } from '../../shared/queries/query-keys';

/**
 * The assistants connected to the account, each disconnected from here. An assistant connects by
 * showing a code its owner types on the connect page; nothing is copied by hand.
 */
@Component({
  selector: 'nc-assistant-settings',
  imports: [
    DatePipe,
    RouterLink,
    TranslocoDirective,
    ButtonDirective,
    NoticeComponent,
    SettingRowComponent,
    SettingsGroupComponent,
  ],
  templateUrl: './assistant-settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AssistantSettingsComponent {
  private readonly qc = inject(QueryClient);
  private readonly dialogs = inject(DialogService);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  protected readonly grants = injectQuery(() => ({
    queryKey: qk.aiGrants(),
    queryFn: async () => unwrap(await aiGrantsControllerGrants()),
  }));
  private readonly revoking = injectMutation(() => ({
    mutationFn: async (grantId: string) =>
      unwrap(await aiGrantsControllerRevoke({ path: { grantId } })),
    onSuccess: () => this.qc.invalidateQueries({ queryKey: qk.aiGrants() }),
    onError: () => {
      this.toasts.show(this.transloco.translate('settings.ai.revokeFailed'), 'error');
    },
  }));

  protected async revoke(grant: AiGrantDto): Promise<void> {
    const confirmed = await this.dialogs.confirmDanger({
      title: this.transloco.translate('settings.ai.revokeTitle', { name: grant.clientName }),
      message: this.transloco.translate('settings.ai.revokeMessage'),
      confirmLabel: this.transloco.translate('settings.ai.revoke'),
    });
    if (!confirmed) {
      return;
    }
    this.revoking.mutate(grant.id);
  }
}
