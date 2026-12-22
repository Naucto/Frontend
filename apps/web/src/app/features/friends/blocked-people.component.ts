import { DatePipe } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  output,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ArrowLinkDirective,
  ButtonDirective,
  ErrorStateComponent,
  PagerComponent,
} from '@naucto/ui';

import { AuthStore } from '../../core/auth/auth.store';
import type { NamedPerson } from '../../shared/friends/named-person';
import { PersonBlock } from '../../shared/friends/person-block.service';
import { injectBlockedPeople } from '../../shared/queries/blocks.queries';
import { UserAvatarComponent } from '../../shared/user-avatar.component';

/** The people the viewer blocked, page after page, each with the way back. */
@Component({
  selector: 'nc-blocked-people',
  imports: [
    ArrowLinkDirective,
    ButtonDirective,
    DatePipe,
    ErrorStateComponent,
    PagerComponent,
    RouterLink,
    TranslocoDirective,
    UserAvatarComponent,
  ],
  templateUrl: './blocked-people.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
})
export class BlockedPeopleComponent {
  readonly unblocked = output();
  private readonly auth = inject(AuthStore);
  private readonly blocks = inject(PersonBlock);
  protected readonly unblocking = signal(false);
  protected readonly page = signal(1);
  protected readonly blocked = injectBlockedPeople(
    () => this.page(),
    () => this.auth.isAuthenticated(),
  );
  protected readonly pages = computed(() => {
    const blocked = this.blocked.data();
    return blocked ? Math.max(1, Math.ceil(blocked.total / blocked.limit)) : 1;
  });

  constructor() {
    // The last person of the last page was unblocked: the page before is the last one now.
    effect(() => {
      if (this.blocked.data() && !this.blocked.isPlaceholderData()) {
        const last = this.pages();
        this.page.update((page) => Math.min(page, last));
      }
    });
  }

  protected async unblock(person: NamedPerson): Promise<void> {
    this.unblocking.set(true);
    await this.blocks.unblock(person, () => {
      this.unblocked.emit();
    });
    this.unblocking.set(false);
  }
}
