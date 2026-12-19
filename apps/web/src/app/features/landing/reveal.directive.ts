import { DestroyRef, Directive, ElementRef, inject, signal } from '@angular/core';
import { prefersStill } from '@naucto/ui';

/**
 * A section of the landing that arrives once it is scrolled to: `shown` turns on when its top
 * comes a fifth of the way up the window, and never turns off. The host then carries
 * `data-shown`, which is what the page's stylesheet dissolves its `data-reveal` parts in on, and
 * its typed titles read `shown` to type themselves.
 *
 * Where motion is to stay still, or nothing can watch the window, it is shown from the start.
 */
@Directive({
  selector: '[ncReveal]',
  host: { '[attr.data-shown]': 'shown() ? "" : null' },
})
export class RevealDirective {
  readonly shown = signal(false);

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    if (typeof IntersectionObserver === 'undefined' || prefersStill(host)) {
      this.shown.set(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          this.shown.set(true);
          observer.disconnect();
        }
      },
      { rootMargin: '0px 0px -20% 0px' },
    );
    observer.observe(host);
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
    });
  }
}
