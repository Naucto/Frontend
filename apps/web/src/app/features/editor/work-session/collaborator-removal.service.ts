import { inject, Injectable } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { projectControllerRemoveCollaborator } from '@naucto/api-client';
import { ToastService } from '@naucto/ui';

import { unwrap } from '../../../core/api/api-errors';

/** Takes a person off a project at once, and says how it went. Only its creator may. */
@Injectable({ providedIn: 'root' })
export class CollaboratorRemoval {
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  /** Whether they are off the project. */
  async remove(projectId: string, person: { id: string; name: string }): Promise<boolean> {
    try {
      unwrap(
        await projectControllerRemoveCollaborator({
          path: { id: projectId },
          body: { userId: person.id },
        }),
      );
    } catch (error: unknown) {
      this.toasts.show(
        error instanceof Error ? error.message : this.transloco.translate('share.removeFailed'),
        'error',
      );
      return false;
    }
    this.toasts.show(this.transloco.translate('share.removed', { name: person.name }), 'success');
    return true;
  }
}
