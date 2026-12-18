import { ChangeDetectionStrategy, Component, input } from '@angular/core';

import { type IconName } from '../icons/glyphs';
import { IconComponent } from './icon.component';

/** Centered empty state: an icon in its well, a title, a hint, and the call to action under them. */
@Component({
  selector: 'nc-empty-state',
  imports: [IconComponent],
  templateUrl: './empty-state.component.html',
  host: {
    class: 'flex flex-col items-center justify-center gap-[10px] px-3 py-[36px] text-center',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmptyStateComponent {
  readonly icon = input.required<IconName>();
  readonly title = input.required<string>();
  readonly hint = input<string>();
  /**
   * The rank of the title: 2 where the state stands for a section of the page, right under its h1,
   * and 3 inside a section that has a heading of its own.
   */
  readonly level = input<2 | 3>(3);
}
