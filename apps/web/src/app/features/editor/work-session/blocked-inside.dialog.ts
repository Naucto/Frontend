import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  inject,
  Injector,
  signal,
  viewChildren,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ArrowLinkDirective,
  ButtonDirective,
  DialogShellComponent,
  SettingRowComponent,
} from '@naucto/ui';

import { type NamedPerson, nameOf } from '../../../shared/friends/named-person';
import { UserAvatarComponent } from '../../../shared/user-avatar.component';
import { CollaboratorRemoval } from './collaborator-removal.service';

export interface BlockedInsideData {
  title: string;
  projectId: string;
  /** The people the viewer blocked who are in the project. */
  people: readonly NamedPerson[];
  /** Whether the project is the viewer's, who may then take them off it. */
  mine: boolean;
}

/** `open` goes in, `away` is already on the way to a profile; closed without one, it stays out. */
export type BlockedInsideAnswer = 'open' | 'away';

/** Said without the comma English may put before the last `and`. */
const NAMES = new Intl.ListFormat('en-GB', { type: 'conjunction' });

export const listNames = (people: readonly NamedPerson[]): string =>
  NAMES.format(people.map(nameOf));

/**
 * Asked before anything shows the viewer to somebody they blocked: go in and be seen, or not.
 * `BlockedInside` opens it.
 */
@Component({
  selector: 'nc-blocked-inside-dialog',
  imports: [
    ArrowLinkDirective,
    ButtonDirective,
    DialogShellComponent,
    RouterLink,
    SettingRowComponent,
    TranslocoDirective,
    UserAvatarComponent,
  ],
  templateUrl: './blocked-inside.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BlockedInsideDialog {
  protected readonly data = inject<BlockedInsideData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<BlockedInsideAnswer>>(DialogRef);
  private readonly removal = inject(CollaboratorRemoval);
  private readonly injector = inject(Injector);
  private readonly removeButtons = viewChildren<ElementRef<HTMLElement>>('removeButton');
  private removing = false;

  protected readonly inside = signal(this.data.people);
  protected readonly nameOf = nameOf;
  /** The names as a sentence holds them, each beside the comma or the `and` that follows it. */
  protected readonly sentence = computed(() => {
    const people = this.data.people.values();
    return NAMES.formatToParts(this.data.people.map(nameOf)).map(({ type, value }) => ({
      text: value,
      person: type === 'element' ? people.next().value : undefined,
    }));
  });

  /** A name opened in another tab leaves the question where it is. */
  protected follow(event: MouseEvent): void {
    if (!(event.ctrlKey || event.metaKey || event.shiftKey || event.altKey)) {
      this.ref.close('away');
    }
  }

  protected async remove(person: NamedPerson): Promise<void> {
    if (this.removing) {
      return;
    }
    this.removing = true;
    const removed = await this.removal.remove(this.data.projectId, {
      id: person.id,
      name: nameOf(person),
    });
    this.removing = false;
    if (!removed) {
      return;
    }
    this.inside.update((people) => people.filter((each) => each.id !== person.id));
    if (!this.inside().length) {
      this.ref.close('open');
      return;
    }
    // The button pressed went with its row, and the keyboard would be left nowhere.
    afterNextRender(() => this.removeButtons().at(0)?.nativeElement.focus(), {
      injector: this.injector,
    });
  }
}
