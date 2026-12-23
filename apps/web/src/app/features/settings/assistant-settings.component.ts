import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  type AiGrantDto,
  aiGrantsControllerGrants,
  aiGrantsControllerRevoke,
  aiGrantsControllerRevokeAll,
} from '@naucto/api-client';
import {
  ButtonDirective,
  DialogService,
  MarkComponent,
  NoticeComponent,
  SegmentedComponent,
  type SegmentOption,
  SettingRowComponent,
  SettingsGroupComponent,
  ToastService,
} from '@naucto/ui';
import { injectMutation, injectQuery, QueryClient } from '@tanstack/angular-query-experimental';

import { unwrap } from '../../core/api/api-errors';
import { AppConfigService } from '../../core/config/app-config';
import { qk } from '../../shared/queries/query-keys';

type Client = 'claude' | 'codex' | 'opencode';

/** Adds the server under the name `naucto`, then signs in: the client opens Naucto to approve it. */
function commandsFor(client: Client, url: string): string[] {
  switch (client) {
    case 'claude':
      // Claude Code signs in from /mcp, or by itself the first time a tool is used.
      return [`claude mcp add --transport http -s user naucto ${url}`];
    case 'codex':
      return [`codex mcp add naucto --url ${url}`, 'codex mcp login naucto'];
    case 'opencode':
      return [`opencode mcp add --global naucto --url ${url}`, 'opencode mcp auth naucto'];
  }
}

/**
 * The assistants connected to the account, each disconnected from here. With none connected, how
 * to connect one: a sentence to give the assistant, or the commands of the common clients. Either
 * way the client signs in through Naucto in the browser; no key is copied by hand.
 */
@Component({
  selector: 'nc-assistant-settings',
  imports: [
    DatePipe,
    RouterLink,
    TranslocoDirective,
    ButtonDirective,
    MarkComponent,
    NoticeComponent,
    SegmentedComponent,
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
  private readonly config = inject(AppConfigService);
  /** Where assistants connect; empty in a deployment that runs no MCP server. */
  protected readonly mcpUrl = computed(() => this.config.config().mcpUrl);
  protected readonly clients: readonly SegmentOption<Client>[] = [
    { value: 'claude', label: 'Claude Code' },
    { value: 'codex', label: 'Codex' },
    { value: 'opencode', label: 'OpenCode' },
  ];
  protected readonly client = signal<Client>('claude');
  /** The commands that add the server to the chosen client and sign it in, one per line. */
  protected readonly commands = computed(() => commandsFor(this.client(), this.mcpUrl()));
  /** Which text was just copied, so its button says so for a moment. */
  protected readonly copied = signal<string | null>(null);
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

  protected readonly revokingAll = injectMutation(() => ({
    mutationFn: async () => unwrap(await aiGrantsControllerRevokeAll()),
    // Refused too, some may have gone: the list says which are left.
    onSettled: () => this.qc.invalidateQueries({ queryKey: qk.aiGrants() }),
    onError: () => {
      this.toasts.show(this.transloco.translate('settings.ai.revokeFailed'), 'error');
    },
  }));

  protected copy(text: string, key: string): void {
    void navigator.clipboard.writeText(text).then(
      () => {
        this.copied.set(key);
        setTimeout(() => {
          if (this.copied() === key) {
            this.copied.set(null);
          }
        }, 2000);
      },
      () => {
        this.toasts.show(this.transloco.translate('settings.ai.connect.copyFailed'), 'error');
      },
    );
  }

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

  protected async revokeAll(): Promise<void> {
    const confirmed = await this.dialogs.confirmDanger({
      title: this.transloco.translate('settings.ai.revokeAllTitle'),
      message: this.transloco.translate('settings.ai.revokeAllMessage'),
      confirmLabel: this.transloco.translate('settings.ai.revokeAll'),
    });
    if (confirmed) {
      this.revokingAll.mutate();
    }
  }
}
