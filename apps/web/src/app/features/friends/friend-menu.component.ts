import {
  ChangeDetectionStrategy,
  Component,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ButtonDirective,
  IconComponent,
  OptionDirective,
  PopoverDirective,
  PopoverPanelComponent,
} from '@naucto/ui';

/** What can be done about a friend, behind the dots at the end of the row that names them. */
@Component({
  selector: 'nc-friend-menu',
  imports: [
    ButtonDirective,
    IconComponent,
    OptionDirective,
    PopoverDirective,
    PopoverPanelComponent,
    TranslocoDirective,
  ],
  templateUrl: './friend-menu.component.html',
  host: { class: 'relative inline-flex shrink-0' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FriendMenuComponent {
  readonly name = input.required<string>();
  readonly remove = output();
  protected readonly open = signal(false);
  private readonly popover = viewChild(PopoverDirective);

  /**
   * Closed before the question opens, not by the popover's model on the next check: the focus is
   * then back on the dots, which is where the dialog returns it.
   */
  protected askRemove(): void {
    this.popover()?.close();
    this.remove.emit();
  }
}
