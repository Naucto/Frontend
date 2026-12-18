import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  model,
  type TemplateRef,
} from '@angular/core';

import { closedBy } from './disabled-scope.directive';
import { MarkComponent } from './mark.component';
import { PopoverDirective } from './popover.directive';
import { CELL, joined } from './selection-styles';
import { TOGGLE_ON, type ToggleAccent } from './toggle-button.component';
import { TooltipDirective } from './tooltip.directive';

export type SplitButtonSize = 'sm' | 'strip' | 'bar';

/** The height and type of each size, then the width of its menu half. */
const BOX: Record<SplitButtonSize, string> = {
  sm: 'h-(--nc-h-sm) text-label',
  strip: 'h-(--nc-h-md) text-label',
  bar: 'h-(--nc-h-bar) text-body',
};
const MENU_WIDTH: Record<SplitButtonSize, string> = {
  sm: 'w-[27px]',
  strip: 'w-[30px]',
  bar: 'w-[36px]',
};

/**
 * Focus is a rectangle a kit pixel wide laid against the outside of the focused half's frame, skirt
 * included, and drawn over its neighbour.
 */
const FOCUS = 'focus-visible:z-10 focus-visible:outline-offset-0 focus-visible:outline-3';

/**
 * A switch and the menu that sets it, as one control: the two halves of one frame, a line between
 * them. On, the switch sinks and takes the accent while the menu half stays raised.
 */
@Component({
  selector: 'nc-split-button',
  imports: [MarkComponent, PopoverDirective, TooltipDirective],
  templateUrl: './split-button.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'relative inline-flex' },
})
export class SplitButtonComponent {
  readonly size = input<SplitButtonSize>('strip');
  readonly accent = input<ToggleAccent>('gold');
  readonly checked = model(false);
  readonly disabled = input(false, { transform: booleanAttribute });
  /** The main half's name, for when its visible words are hidden or say less. */
  readonly label = input<string>();
  /** The menu half's name, read and shown as its tooltip. */
  readonly menuLabel = input.required<string>();
  readonly menu = input.required<TemplateRef<unknown>>();
  protected readonly closed = closedBy(() => this.disabled());

  private readonly cell = computed(() => {
    const large = this.size() === 'bar';
    // A cell is a small frame; the bar is the one size drawn on a large one.
    const frame = large ? CELL.replace('raised-sm', 'raised-lg') : CELL;
    return `${frame} ${BOX[this.size()]} inline-flex items-center font-ui tracking-tag whitespace-nowrap uppercase text-ink-3 ${FOCUS}`;
  });

  protected readonly mainClass = computed(
    () =>
      `${this.cell()} ${TOGGLE_ON[this.accent()]} ${joined(true, false, this.size() === 'bar')} gap-[6px] px-[10px]`,
  );

  /**
   * The line between the halves is drawn inside this half, and a large frame's right side is two
   * columns deep with only the outer one a line: the padding is what puts the glyph in the middle of
   * the face. Focused, the line gives way to the rectangle on that side.
   */
  protected readonly menuClass = computed(() => {
    const large = this.size() === 'bar';
    return (
      `${this.cell()} ${joined(false, true, large)} ${large ? 'pl-[6px]' : 'pl-[3px]'} ` +
      `${MENU_WIDTH[this.size()]} shrink-0 justify-center focus-visible:before:hidden ` +
      'aria-expanded:bevel-lit aria-expanded:text-ink'
    );
  });

  protected toggle(): void {
    this.checked.set(!this.checked());
  }
}
