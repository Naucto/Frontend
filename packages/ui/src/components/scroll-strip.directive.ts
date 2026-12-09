import { computed, DestroyRef, Directive, ElementRef, inject, signal } from '@angular/core';

@Directive({
  selector: '[ncScrollStrip]',
  exportAs: 'ncScrollStrip',
  host: { '(scroll)': 'measure()' },
})
export class ScrollStripDirective {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly scrolled = signal(0);
  private readonly overflow = signal(0);
  readonly canScrollBack = computed(() => this.scrolled() > 1);
  readonly canScrollOn = computed(() => this.scrolled() < this.overflow() - 1);

  constructor() {
    if (typeof ResizeObserver === 'undefined') {
      return;
    }
    const box = this.host.nativeElement;
    const sizes = new ResizeObserver(() => {
      this.measure();
    });
    const watchItems = (): void => {
      for (const item of box.children) {
        sizes.observe(item);
      }
    };
    const items = new MutationObserver(() => {
      watchItems();
      this.measure();
    });
    sizes.observe(box);
    watchItems();
    items.observe(box, { childList: true });
    inject(DestroyRef).onDestroy(() => {
      sizes.disconnect();
      items.disconnect();
    });
  }

  measure(): void {
    const box = this.host.nativeElement;
    this.scrolled.set(box.scrollLeft);
    this.overflow.set(box.scrollWidth - box.clientWidth);
  }

  /** A screenful at a time, which is the move somebody clicking an arrow is asking for. */
  page(direction: number): void {
    const box = this.host.nativeElement;
    box.scrollBy?.({ left: direction * box.clientWidth, behavior: 'smooth' });
  }
}
