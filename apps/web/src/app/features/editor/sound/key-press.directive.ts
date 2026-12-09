import { DOCUMENT } from '@angular/common';
import { Directive, ElementRef, inject, output, signal } from '@angular/core';

/**
 * A press is a glissando as much as a note: the pointer is captured by the keyboard rather than
 * by the key it landed on, so a drag across the keys lets each one go and sounds the next as it
 * is crossed. Which key is down is state, not `:active`, for the same reason — capture pins the
 * browser's own hover and active states to the key that was pressed first.
 */
@Directive({
  selector: '[ncKeyPress]',
  host: {
    '(pointermove)': 'move($event)',
    '(pointerup)': 'up()',
    '(pointercancel)': 'up()',
    '(lostpointercapture)': 'up()',
  },
})
export class KeyPressDirective {
  readonly pressed = output<number>();
  /** The key was let go. The note it started sounds until this arrives. */
  readonly released = output();
  /** The key under the pointer while it is down; nothing between presses. */
  readonly held = signal<number | null>(null);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);

  down(event: PointerEvent, pitch: number): void {
    if (event.button !== 0) {
      return;
    }
    this.host.nativeElement.setPointerCapture(event.pointerId);
    this.held.set(pitch);
    this.pressed.emit(pitch);
  }

  protected move(event: PointerEvent): void {
    const was = this.held();
    if (was === null) {
      return;
    }
    const key = this.document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>('[data-pitch]');
    const pitch = key ? Number(key.dataset.pitch) : null;
    if (pitch === null || pitch === was) {
      return;
    }
    this.released.emit();
    this.held.set(pitch);
    this.pressed.emit(pitch);
  }

  protected up(): void {
    if (this.held() === null) {
      return;
    }
    this.held.set(null);
    this.released.emit();
  }
}
