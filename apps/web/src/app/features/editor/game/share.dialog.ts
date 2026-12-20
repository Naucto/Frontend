import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  projectControllerAddCollaborator,
  projectControllerRemoveCollaborator,
} from '@naucto/api-client';
import {
  ButtonDirective,
  ChipComponent,
  DialogShellComponent,
  PresenceTagComponent,
  SettingRowComponent,
  SettingsGroupComponent,
  ToastService,
} from '@naucto/ui';

import { unwrap } from '../../../core/api/api-errors';
import { PersonSearchComponent } from '../../../shared/person-search.component';
import type { PersonHit } from '../../../shared/queries/search.queries';
import { UserAvatarComponent } from '../../../shared/user-avatar.component';
import type { SessionPresenceService } from '../work-session/session-presence.service';
import type { SessionSaveService } from '../work-session/session-save.service';
import type { WorkSessionService } from '../work-session/work-session.service';

export async function addCollaborator(projectId: string, handle: string): Promise<void> {
  const body = handle.includes('@') ? { email: handle } : { username: handle };
  unwrap(await projectControllerAddCollaborator({ path: { id: projectId }, body }));
}

/** SHARE: who the project belongs to, and adding somebody to it. */
@Component({
  selector: 'nc-share-dialog',
  imports: [
    TranslocoDirective,
    UserAvatarComponent,
    ButtonDirective,
    ChipComponent,
    DialogShellComponent,
    PersonSearchComponent,
    PresenceTagComponent,
    SettingRowComponent,
    SettingsGroupComponent,
  ],
  templateUrl: './share.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShareDialogComponent {
  protected readonly data = inject<{
    session: WorkSessionService;
    saves: SessionSaveService;
    presence: SessionPresenceService;
  }>(DIALOG_DATA);
  protected readonly ref = inject(DialogRef);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  /**
   * The project's collaborators, whether or not they are connected to the session right now, and
   * for those who are, the first of their editors in the room that says which tab it shows.
   */
  protected readonly people = computed(() => {
    const project = this.data.session.project();
    if (!project) {
      return [];
    }
    const room = this.data.presence.collaborators();
    return project.collaborators.map((collaborator) => {
      const editor = room.find((present) => present.userId === collaborator.id && present.view);
      return {
        id: collaborator.id,
        username: collaborator.username,
        isCreator: collaborator.id === project.creator.id,
        here: editor?.view && { tab: editor.view.tab, colour: editor.colour },
      };
    });
  });

  protected readonly memberIds = computed(() => this.people().map((person) => person.id));

  /** Only the creator may add or remove; the endpoint is behind a guard that says so. */
  protected readonly isCreator = computed(
    () => this.data.session.project()?.creator.id === this.data.session.myUserId,
  );

  protected async invite(person: PersonHit): Promise<void> {
    try {
      await addCollaborator(this.data.session.id, person.username);
    } catch (error: unknown) {
      // The server's own message tells the refusals apart.
      this.toasts.show(
        error instanceof Error ? error.message : this.transloco.translate('share.inviteFailed'),
        'error',
      );
      return;
    }
    this.toasts.show(
      this.transloco.translate('share.invited', { name: person.username }),
      'success',
    );
    // The add is done whatever the read-back answers: one that fails leaves the list behind, and
    // saying the add failed would have it tried again.
    await this.data.saves.refreshProject().catch(() => undefined);
  }

  protected async remove(person: { id: string; username: string }): Promise<void> {
    try {
      unwrap(
        await projectControllerRemoveCollaborator({
          path: { id: this.data.session.id },
          body: { userId: person.id },
        }),
      );
    } catch (error: unknown) {
      this.toasts.show(
        error instanceof Error ? error.message : this.transloco.translate('share.removeFailed'),
        'error',
      );
      return;
    }
    this.toasts.show(
      this.transloco.translate('share.removed', { name: person.username }),
      'success',
    );
    await this.data.saves.refreshProject().catch(() => undefined);
  }
}
