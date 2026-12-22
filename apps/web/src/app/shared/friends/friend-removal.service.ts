import { inject, Injectable } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import {
  type FriendDto,
  friendsControllerRemove,
  type FriendshipStatusDto,
} from '@naucto/api-client';
import { DialogService, ToastService } from '@naucto/ui';
import { QueryClient } from '@tanstack/angular-query-experimental';

import { ApiError, unwrap } from '../../core/api/api-errors';
import { GoodStandingAction } from '../moderation/good-standing-action';
import { qk } from '../queries/query-keys';

export type Friended = Pick<FriendDto, 'id' | 'username'> & { nickname?: string | null };

/** Ends a friendship from anywhere a friend is named, once the viewer confirms it. */
@Injectable({ providedIn: 'root' })
export class FriendRemoval {
  private readonly dialogs = inject(DialogService);
  private readonly standing = inject(GoodStandingAction);
  private readonly queries = inject(QueryClient);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);

  /** `onRemoved` runs once the friendship is over, and not when the viewer backs out or it fails. */
  ask(friend: Friended, onRemoved: () => void): void {
    this.standing.run(() => {
      void this.confirmAndRemove(friend, onRemoved);
    });
  }

  private async confirmAndRemove(friend: Friended, onRemoved: () => void): Promise<void> {
    const name = friend.nickname?.length ? friend.nickname : friend.username;
    const confirmed = await this.dialogs.confirmDanger({
      title: this.transloco.translate('friends.removeTitle', { name }),
      message: this.transloco.translate('friends.removeMessage', { name }),
      confirmLabel: this.transloco.translate('friends.removeConfirm'),
    });
    if (!confirmed) {
      return;
    }
    try {
      unwrap(await friendsControllerRemove({ path: { userId: friend.id } }));
    } catch (error) {
      // Not friends any more: the other side removed the viewer first, and nothing told this page.
      if (!(error instanceof ApiError && error.status === 404)) {
        this.toasts.show(this.transloco.translate('friends.removeFailed', { name }), 'error');
        return;
      }
    }
    this.queries.setQueryData<FriendDto[]>(qk.friends(), (friends) =>
      friends?.filter((each) => each.id !== friend.id),
    );
    // Already stale: a request sent from another page makes it PENDING without touching this key.
    this.queries.setQueryData<FriendshipStatusDto>(
      qk.friendship(friend.id),
      { status: 'NONE' },
      { updatedAt: 0 },
    );
    void this.queries.invalidateQueries({ queryKey: qk.friends() });
    this.toasts.show(this.transloco.translate('friends.removed', { name }), 'success');
    onRemoved();
  }
}
