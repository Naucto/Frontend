import { inject, Injectable } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { blocksControllerBlock, blocksControllerUnblock } from '@naucto/api-client';
import { DialogService, ToastService } from '@naucto/ui';

import { ApiError, unwrap } from '../../core/api/api-errors';
import { GoodStandingAction } from '../moderation/good-standing-action';
import { type NamedPerson, nameOf } from './named-person';
import { PeopleReload } from './people-reload.service';

/** Blocks a person from anywhere they are named, once the viewer confirms it, and lets them back. */
@Injectable({ providedIn: 'root' })
export class PersonBlock {
  private readonly dialogs = inject(DialogService);
  private readonly standing = inject(GoodStandingAction);
  private readonly people = inject(PeopleReload);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  private async confirmAndBlock(person: NamedPerson, onBlocked: () => void): Promise<void> {
    const name = nameOf(person);
    const confirmed = await this.dialogs.confirmDanger({
      title: this.transloco.translate('friends.blockTitle', { name }),
      message: this.transloco.translate('friends.blockMessage', { name }),
      confirmLabel: this.transloco.translate('friends.block'),
    });
    if (!confirmed) {
      return;
    }
    try {
      unwrap(await blocksControllerBlock({ path: { userId: person.id } }));
    } catch (error) {
      const tooMany = error instanceof ApiError && error.status === 429;
      this.toasts.show(
        this.transloco.translate(tooMany ? 'friends.blockTooMany' : 'friends.blockFailed', {
          name,
        }),
        'error',
      );
      return;
    }
    this.toasts.show(this.transloco.translate('friends.blockDone', { name }), 'success');
    onBlocked();
    await this.people.reload();
  }

  private async letBack(person: NamedPerson, onUnblocked: () => void): Promise<void> {
    const name = nameOf(person);
    try {
      unwrap(await blocksControllerUnblock({ path: { userId: person.id } }));
    } catch {
      this.toasts.show(this.transloco.translate('friends.unblockFailed', { name }), 'error');
      return;
    }
    this.toasts.show(this.transloco.translate('friends.unblockDone', { name }), 'success');
    onUnblocked();
    await this.people.reload();
  }

  /** `onBlocked` runs once they are blocked, and not when the viewer backs out or it fails. */
  ask(person: NamedPerson, onBlocked: () => void): void {
    this.standing.run(() => {
      void this.confirmAndBlock(person, onBlocked);
    });
  }

  /** At once, with nothing to confirm. Resolves when the screens hold what the server now says. */
  unblock(person: NamedPerson, onUnblocked: () => void): Promise<void> {
    return new Promise((resolve) => {
      this.standing.run(() => {
        void this.letBack(person, onUnblocked).finally(resolve);
      }, resolve);
    });
  }
}
