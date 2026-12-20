import { DOCUMENT } from '@angular/common';
import { Directive, ElementRef, inject, output, signal } from '@angular/core';

const MIDDLE_C = 60;
const STEPS: Partial<Record<string, number>> = {
  ArrowUp: 1,
  ArrowRight: 1,
  ArrowDown: -1,
  ArrowLeft: -1,
};

/**
 * A press is a glissando as much as a note: the pointer is captured by the keyboard rather than
 * by the key it landed on, so a drag across the keys lets each one go and sounds the next as it
 * is crossed. Which key is down is state, not `:active`, for the same reason — capture pins the
 * browser's own hover and active states to the key that was pressed first.
 *
 * A keyboard is one tab stop: the arrows walk its keys and Enter or Space holds the one with the
 * focus until it is let go, so a key is played as long as it is held, as under a pointer.
 */
@Directive({
  selector: '[ncKeyPress]',
  host: {
    '(pointermove)': 'move($event)',
    '(pointerup)': 'up()',
    '(pointercancel)': 'up()',
    '(lostpointercapture)': 'up()',
    '(keyup)': 'keyUp($event)',
    '(focusout)': 'leave($event)',
  },
})
export class KeyPressDirective {
  readonly pressed = output<number>();
  /** The key was let go. The note it started sounds until this arrives. */
  readonly released = output();
  /** The key held down, by the pointer or by Enter or Space; nothing between presses. */
  readonly held = signal<number | null>(null);
  /** The key last pressed or walked to, which Tab comes back to. */
  private readonly current = signal<number | null>(null);

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly document = inject(DOCUMENT);

  down(event: PointerEvent, pitch: number): void {
    if (event.button !== 0) {
      return;
    }
    this.host.nativeElement.setPointerCapture(event.pointerId);
    this.current.set(pitch);
    this.held.set(pitch);
    this.pressed.emit(pitch);
  }

  /** The key that takes the tab stop: the last one reached, else middle C, kept within the keys. */
  tabStop(from: number, to: number): number {
    const current = this.current();
    if (current !== null && current >= from && current <= to) {
      return current;
    }
    return Math.min(to, Math.max(from, MIDDLE_C));
  }

  /** Up and Right go up in pitch whichever way the keys are laid out. */
  keyDown(event: KeyboardEvent, pitch: number): void {
    const step = STEPS[event.key];
    if (step !== undefined) {
      event.preventDefault();
      const next = this.host.nativeElement.querySelector<HTMLElement>(
        `[data-pitch="${String(pitch + step)}"]`,
      );
      if (next) {
        this.up();
        this.current.set(pitch + step);
        next.focus();
      }
      return;
    }
    if (event.key === 'Enter' || event.key === ' ') {
      // Space would scroll the roll, and a held key repeats its keydown.
      event.preventDefault();
      if (!event.repeat && this.held() === null) {
        this.current.set(pitch);
        this.held.set(pitch);
        this.pressed.emit(pitch);
      }
    }
  }

  protected keyUp(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ' ') {
      this.up();
    }
  }

  /**
   * A key held from the keyboard gets no keyup once the focus is elsewhere. Only leaving the keys
   * counts: a pointer press on one key moves the focus off another after it has started its note.
   */
  protected leave(event: FocusEvent): void {
    if (!this.host.nativeElement.contains(event.relatedTarget as Node | null)) {
      this.up();
    }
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
