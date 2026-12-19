import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  input,
  viewChild,
} from '@angular/core';

import { ButtonDirective } from './button.directive';

/**
 * The first stop of a page for the keyboard: a button that floats over the top of the page while it
 * has the focus, moves nothing, and sends the focus past the bars to `target` (RGAA 12.7). Its layer
 * is the browser's top layer, opened once, so nothing the page positions can paint over it.
 */
@Component({
  selector: 'nc-skip-link',
  imports: [ButtonDirective],
  templateUrl: './skip-link.component.html',
  // No box of its own: a shell laid out as a grid would give it a track.
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SkipLinkComponent {
  /** Where the focus goes. It takes `tabindex="-1"`, so the next Tab is its first control. */
  readonly target = input.required<HTMLElement>();
  readonly label = input.required<string>();
  private readonly layer = viewChild.required<ElementRef<HTMLElement>>('layer');

  constructor() {
    afterNextRender(() => {
      const layer = this.layer().nativeElement;
      // A browser without popovers (and jsdom) still has the link, in the page's own layers.
      if ('showPopover' in layer) {
        layer.showPopover();
      }
    });
  }

  /** The focus moves, the address does not: a `#` would reach the router as a navigation. */
  protected skip(event: Event): void {
    event.preventDefault();
    this.target().focus();
  }
}
