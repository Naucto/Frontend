import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

import { type MarkName } from '../icons/glyphs';
import { EdgeHandleComponent } from './edge-handle.component';

/** Which side of the column draws the line that separates it from what it sits beside. */
export type PanelEdge = 'left' | 'right' | 'none';

const EDGE: Record<PanelEdge, string> = {
  left: 'border-l-3 border-line',
  right: 'border-r-3 border-line',
  none: '',
};

/**
 * A fixed-width column of editor furniture: one head row, then whatever it holds.
 *
 * The width arrives as a number rather than a class because Tailwind reads source text and cannot
 * see a computed one. A column establishes a positioned ancestor, so an `nc-edge-handle` inside it
 * hangs on its edge.
 *
 * With a title the head row reads left to right as name then controls; without one the controls
 * start at the left, which is what a toolbar wants.
 */
@Component({
  selector: 'nc-panel-column',
  imports: [EdgeHandleComponent],
  templateUrl: './panel-column.component.html',
  host: {
    class: 'relative flex min-h-0 flex-col bg-panel',
    '[class]': 'edgeClass()',
    '[style.width.px]': 'folded() ? 0 : width()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PanelColumnComponent {
  readonly title = input<string>();
  readonly width = input<number>();
  readonly edge = input<PanelEdge>('left');
  readonly folded = input(false);
  readonly foldLabel = input('');
  readonly foldToggled = output();

  protected readonly edgeClass = computed(() => EDGE[this.edge()]);
  protected readonly foldMark = computed<MarkName>(() =>
    this.folded() === (this.edge() === 'left') ? 'chevron-left' : 'chevron-right',
  );
}
