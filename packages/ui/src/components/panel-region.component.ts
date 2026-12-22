import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import { type IconName } from '../icons/glyphs';
import { IconComponent } from './icon.component';
import { MarkComponent } from './mark.component';
import { TooltipDirective } from './tooltip.directive';

/** How far the switch reaches over what stands beside the region, which leaves it that much room. */
export const PANEL_SWITCH_REACH = 45;

/**
 * How a region is showing its two panels.
 *
 * - `primary` — the secondary is closed.
 * - `beside`  — both, the secondary in a track of its own.
 * - `instead` — the secondary in the primary's track, because there is not room for two.
 */
export type PanelRegionMode = 'primary' | 'beside' | 'instead';

/**
 * Where the primary is not showing, its track is narrowed to nothing rather than hidden: taking it
 * out of the layout would take anything floating out of the flow beneath it with it. So the region
 * only sets the track, and a panel that finds itself in a track of no width has to fold its own
 * contents away.
 */
@Component({
  selector: 'nc-panel-region',
  imports: [IconComponent, MarkComponent, TooltipDirective],
  templateUrl: './panel-region.component.html',
  host: { class: 'relative flex h-full min-h-0' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PanelRegionComponent {
  readonly secondaryOpen = input(false);
  readonly viewportWidth = input.required<number>();
  /** Viewport width at which the secondary stops borrowing the primary's track and gets its own. */
  readonly splitAt = input.required<number>();
  readonly primaryWidth = input(0);
  readonly secondaryWidth = input(0);
  /**
   * What the tab on the region's edge opens, in the caller's own words. Empty for a region with
   * nothing to switch to, which is what leaves the tab out.
   */
  readonly switchLabel = input('');
  readonly switchIcon = input<IconName>('book-open');
  readonly switched = output();
  protected readonly SWITCH_REACH = PANEL_SWITCH_REACH;

  readonly mode = computed<PanelRegionMode>(() => {
    if (!this.secondaryOpen()) {
      return 'primary';
    }
    return this.viewportWidth() >= this.splitAt() ? 'beside' : 'instead';
  });

  protected readonly primaryTrack = computed(() =>
    this.mode() === 'instead' ? 0 : this.primaryWidth(),
  );

  /** Borrowing the primary's track means taking its width too, not the width it would have had. */
  protected readonly secondaryTrack = computed(() => {
    const mode = this.mode();
    if (mode === 'primary') {
      return 0;
    }
    return mode === 'beside' ? this.secondaryWidth() : this.primaryWidth();
  });

  /** The switch may stand over a scrollbar: the wheel goes on to what is under it. */
  protected scrollUnder(event: WheelEvent): void {
    const tab = event.currentTarget as HTMLElement;
    tab.ownerDocument
      .elementsFromPoint(event.clientX, event.clientY)
      .find((el) => !tab.contains(el) && /auto|scroll/.test(getComputedStyle(el).overflowY))
      ?.scrollBy(event.deltaX, event.deltaY);
  }
}
