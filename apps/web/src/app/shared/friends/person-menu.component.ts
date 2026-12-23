import {
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ButtonDirective,
  type ButtonVariant,
  IconComponent,
  type IconName,
  OptionDirective,
  type PopoverAlign,
  PopoverDirective,
  PopoverPanelComponent,
} from '@naucto/ui';

export type PersonAction = 'remove' | 'block' | 'report';

const ICONS: Record<PersonAction, IconName> = { remove: 'close', block: 'ban', report: 'flag' };

/**
 * What can be done about a person, behind the dots beside their name. Bare on a card. Beside an
 * action it is the other half of one frame: the action goes inside, the element takes `ncJoined`,
 * and the two share a variant. On a comment it is framed and alone, a `secondary`.
 */
@Component({
  selector: 'nc-person-menu',
  imports: [
    ButtonDirective,
    IconComponent,
    OptionDirective,
    PopoverDirective,
    PopoverPanelComponent,
    TranslocoDirective,
  ],
  templateUrl: './person-menu.component.html',
  host: { class: 'relative inline-flex shrink-0' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PersonMenuComponent {
  readonly name = input.required<string>();
  /** The entries, in the order they are listed; without one there is no menu. */
  readonly actions = input.required<readonly PersonAction[]>();
  readonly variant = input<ButtonVariant>('ghost');
  readonly align = input<PopoverAlign>('end');
  /** The key of what a report is about: the person, or what they wrote. */
  readonly reportLabel = input('moderation.reportProfile');
  readonly remove = output();
  readonly block = output();
  readonly report = output();
  protected readonly ICONS = ICONS;
  protected readonly labels = computed<Record<PersonAction, string>>(() => ({
    remove: 'friends.remove',
    block: 'friends.block',
    report: this.reportLabel(),
  }));
  protected readonly open = signal(false);
  private readonly popover = viewChild(PopoverDirective);

  /**
   * Closed before the question opens, not by the popover's model on the next check: the focus is
   * then back on the dots, which is where the dialog returns it.
   */
  protected pick(action: PersonAction): void {
    this.popover()?.close();
    this[action].emit();
  }
}
