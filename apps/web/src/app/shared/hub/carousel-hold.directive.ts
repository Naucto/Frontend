import { computed, DestroyRef, Directive, ElementRef, inject, signal } from '@angular/core';

/**
 * When a carousel that turns on its own holds still: while the pointer is over it, the focus is
 * inside it, a drag is under way, or it is not on screen (scrolled away, or its tab hidden). Its
 * pause button stops it outright (`stopped`), and its Play is a request to turn now: the button
 * pressed keeps the focus inside, so Play lets go of the focus hold until the next focus arrives.
 *
 * On the element that holds the carousel and its pager; the owner hands `held` to the pager's
 * `paused` and `stopped` to its `stopped`, and calls `stop` from its `stoppedChange`.
 */
@Directive({
  selector: '[ncCarouselHold]',
  exportAs: 'ncCarouselHold',
  host: {
    '(pointerenter)': 'pointed.set(true)',
    '(pointerleave)': 'pointed.set(false)',
    '(focusin)': 'focused.set(true)',
    '(focusout)': 'focused.set(host.contains($any($event).relatedTarget))',
  },
})
export class CarouselHoldDirective {
  readonly pointed = signal(false);
  readonly focused = signal(false);
  /** Set by an owner that can be dragged. */
  readonly dragging = signal(false);
  /** Stopped by its pause button: nothing in it moves until it is pressed again. */
  readonly stopped = signal(false);
  private readonly seen = signal(true);
  readonly held = computed(
    () => this.pointed() || this.focused() || this.dragging() || !this.seen(),
  );
  protected readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  stop(stopped: boolean): void {
    this.stopped.set(stopped);
    if (!stopped) {
      this.focused.set(false);
    }
  }

  constructor() {
    const host = this.host;
    // Where there is nothing to watch with, as under a test DOM, the carousel counts as seen.
    const watch =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            ([entry]) => {
              this.seen.set((entry?.intersectionRatio ?? 0) >= 0.5 && !document.hidden);
            },
            { threshold: [0, 0.5, 1] },
          );
    watch?.observe(host);
    const onVisibility = (): void => {
      if (document.hidden) {
        this.seen.set(false);
      } else {
        watch?.unobserve(host);
        watch?.observe(host);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
      watch?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    });
  }
}
