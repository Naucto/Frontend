import {
  afterRenderEffect,
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  type ElementRef,
  input,
  viewChild,
} from '@angular/core';

/** `boxed` is the framed module (status readouts, scopes); `flush` fills its column (the console). */
export type LcdVariant = 'boxed' | 'flush';

const VARIANT: Record<LcdVariant, { frame: string; pad: string }> = {
  boxed: { frame: 'flat-sm bevel-edge-line-strong bevel-fill-lcd', pad: 'px-2 py-1.5' },
  flush: { frame: 'bg-lcd', pad: 'px-[14px] py-[12px]' },
};

/** A log is gaining lines while its last two, and now, are no further apart than this. */
const PRINTING_MS = 500;

/**
 * Phosphor LCD surface: what the machine says back.
 *
 * The design rules *every* LCD with a veil of its own ink, down to the smallest swatch on the
 * foundations board. That is a different thing from the black scanline laid over the game canvas —
 * a different colour and a different owner — so it lives here rather than in that utility, and both
 * answer to the same preference for anyone who would rather have neither. There is no glow:
 * `text-shadow` appears zero times in the design file.
 *
 * The veil is the ground of the inner box, which is also the one that scrolls: a bevel owns the
 * host's background, and a ground stays put under the lines that scroll over it.
 *
 * With `follow` it is a log: the last line stays in view while lines come in, until the reader
 * scrolls up, and again once they are back down.
 */
@Component({
  selector: 'nc-lcd',
  // Out of the way unless it is measured: what fills the view by a height of 100% goes through it.
  template: `
    <div #view class="veil min-h-0 flex-1 overflow-auto" [class]="look().pad">
      <div #content [class.contents]="!follow()">
        <ng-content />
      </div>
    </div>
  `,
  host: {
    class: 'flex flex-col font-mono text-small text-lcd-ink whitespace-pre-wrap',
    '[class]': 'look().frame',
    '[style.min-height.px]': 'minHeight()',
  },
  styles: `
    .veil {
      background-image: repeating-linear-gradient(
        0deg,
        var(--nc-lcd-veil) 0 1px,
        transparent 1px 3px
      );
    }
    :host-context([data-no-veil]) .veil {
      background-image: none;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LcdComponent {
  readonly minHeight = input<number>();
  readonly variant = input<LcdVariant>('boxed');
  readonly follow = input(false, { transform: booleanAttribute });
  protected readonly look = computed(() => VARIANT[this.variant()]);
  private readonly view = viewChild.required<ElementRef<HTMLElement>>('view');
  private readonly content = viewChild.required<ElementRef<HTMLElement>>('content');
  private following = true;
  /** Where the view was last seen scrolled to, which tells the reader's move from a new line. */
  private top = 0;

  constructor() {
    afterRenderEffect((onCleanup) => {
      if (!this.follow() || typeof ResizeObserver === 'undefined') {
        return;
      }
      const view = this.view().nativeElement;
      const content = this.content().nativeElement;
      // The last line in view when the reader left the end. While lines come in, seeing it whole
      // again is being back: they can come faster than one scrolls, and the end would stay out of
      // reach. In a quiet log only the end is, or the lines printed meanwhile would be jumped over.
      let lastInView: Element | null = null;
      let printedAt = -Infinity;
      let sincePrevious = Infinity;
      const isUnder = (line: Element, by = 0): boolean =>
        line.getBoundingClientRect().bottom > view.getBoundingClientRect().bottom + by;
      const isAtEnd = (): boolean => view.scrollTop >= view.scrollHeight - view.clientHeight - 1;
      const isBack = (): boolean =>
        isAtEnd() ||
        (sincePrevious < PRINTING_MS &&
          performance.now() - printedAt < PRINTING_MS &&
          !(lastInView?.isConnected && isUnder(lastInView)));
      const leave = (moved = 0): void => {
        this.following = false;
        lastInView = content.lastElementChild;
        // Lines printed since the last frame came in under what was in view.
        while (lastInView?.previousElementSibling && isUnder(lastInView, -moved)) {
          lastInView = lastInView.previousElementSibling;
        }
        this.anchor();
      };
      const onScroll = (): void => {
        const moved = view.scrollTop - this.top;
        this.top = view.scrollTop;
        if (moved > 0 && !this.following && isBack()) {
          this.toEnd();
        } else if (moved < 0 && this.following && !isAtEnd()) {
          leave(moved);
        }
      };
      // Firefox scrolls smoothly over several frames, and drops what is left of it when a new line
      // takes the view back to the end: the move up is heard as it is asked for, not as it is made.
      const onUp = (event: WheelEvent | KeyboardEvent): void => {
        const up =
          event instanceof WheelEvent
            ? event.deltaY < 0 && !event.ctrlKey
            : ['ArrowUp', 'PageUp', 'Home'].includes(event.key) ||
              (event.key === ' ' && event.shiftKey);
        if (up && this.following && view.scrollTop > 0) {
          leave();
        }
      };
      // Not template listeners: following scrolls at every new line, and each of those would check
      // the whole page again.
      view.addEventListener('scroll', onScroll, { passive: true });
      view.addEventListener('wheel', onUp, { passive: true });
      view.addEventListener('keydown', onUp);
      // Runs once the frame is laid out, so the end is read without laying it out again.
      const sizes = new ResizeObserver(() => {
        // A hidden view has no size and would pass for one at its end.
        if (this.following || (view.clientHeight > 0 && isAtEnd())) {
          this.toEnd();
        }
      });
      // Not told by the sizes: a full log drops a line for each it gains, and keeps its height.
      const lines = new MutationObserver(() => {
        sincePrevious = performance.now() - printedAt;
        printedAt = performance.now();
      });
      lines.observe(content, { childList: true });
      sizes.observe(view);
      sizes.observe(content);
      onCleanup(() => {
        view.removeEventListener('scroll', onScroll);
        view.removeEventListener('wheel', onUp);
        view.removeEventListener('keydown', onUp);
        lines.disconnect();
        sizes.disconnect();
      });
    });
  }

  /** Goes to the last line and follows from there, for a log that starts over. */
  toEnd(): void {
    const view = this.view().nativeElement;
    this.following = true;
    this.anchor();
    view.scrollTop = view.scrollHeight;
    this.top = view.scrollTop;
  }

  /**
   * The browser holds what is read in place when lines leave from the top. Following, that would
   * lift the view off the end.
   */
  private anchor(): void {
    this.view().nativeElement.style.overflowAnchor = this.following ? 'none' : '';
  }
}
