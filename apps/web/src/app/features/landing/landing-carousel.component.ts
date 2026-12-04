import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import type { HubResponseDto } from '@naucto/api-client';
import {
  ButtonDirective,
  ErrorStateComponent,
  formatCompact,
  IconComponent,
  MediaFrameComponent,
  PagerComponent,
  prefersStill,
  ScrambleDirective,
  SkeletonComponent,
} from '@naucto/ui';
import type { CreateQueryResult } from '@tanstack/angular-query-experimental';

/** How long a game stays in front before the next one takes its place. */
const TURN_MS = 7000;

/** How far `index` is from the front going the short way round, right of it counted positive. */
function awayFrom(front: number, index: number, count: number): number {
  const ahead = (((index - front) % count) + count) % count;
  return ahead > count / 2 ? ahead - count : ahead;
}

/**
 * The games the hub features today, one at a time on a screen: its cover, its clip playing over
 * it while it is in front, its name and the way in to play it. The screen turns on its own until
 * someone points at it, tabs into it or scrolls it away.
 *
 * What is read to a screen reader is one status line; the name that changes through a scramble
 * is hidden from it.
 */
@Component({
  selector: 'nc-landing-carousel',
  imports: [
    RouterLink,
    TranslocoDirective,
    ButtonDirective,
    ErrorStateComponent,
    IconComponent,
    MediaFrameComponent,
    PagerComponent,
    ScrambleDirective,
    SkeletonComponent,
  ],
  templateUrl: './landing-carousel.component.html',
  host: {
    class: 'flat-lg bevel-fill-raised grid justify-items-center gap-[10px] p-1',
    '(pointerenter)': 'pointed.set(true)',
    '(pointerleave)': 'pointed.set(false)',
    '(focusin)': 'focused.set(true)',
    '(focusout)': 'focused.set(!host.contains($any($event).relatedTarget))',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LandingCarouselComponent {
  readonly feed = input.required<CreateQueryResult<HubResponseDto>>();

  protected readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  protected readonly formatCompact = formatCompact;
  protected readonly slots = computed(() => this.feed().data()?.hero ?? []);
  protected readonly names = computed(() => this.slots().map((slot) => slot.game.name));
  private readonly index = signal(0);
  protected readonly current = computed(() =>
    Math.max(0, Math.min(this.index(), this.slots().length - 1)),
  );
  protected readonly slot = computed(() => this.slots()[this.current()]);
  /** The slide on its way out, and the side it leaves by: the one the next does not come from. */
  private readonly leaving = signal<{ index: number; side: number } | null>(null);

  /**
   * Every slide by where it stands: the one in front, the one leaving, and the others waiting a
   * screen away on the side they are nearest by. Only the two that are seen move; a slide that
   * changes sides behind the frame does it at once, or it would cross the screen.
   */
  protected readonly slides = computed(() => {
    const leaving = this.leaving();
    const count = this.slots().length;
    return this.slots().map((slot, i) => {
      const front = i === this.current();
      const leaves = !front && leaving?.index === i;
      const side = front
        ? 0
        : leaves
          ? leaving.side
          : Math.sign(awayFrom(this.current(), i, count));
      return { slot, front, moves: front || leaves, translate: `${String(side * 100)}% 0` };
    });
  });

  /** Whether what moves is left out: no clip, and the screen turns only when asked. */
  protected readonly still = signal(false);
  protected readonly pointed = signal(false);
  protected readonly focused = signal(false);
  private readonly inView = signal(true);
  private readonly tabHidden = signal(false);
  /** Someone is reading it, or nobody can see it: the turning holds. */
  protected readonly held = computed(
    () => this.pointed() || this.focused() || !this.inView() || this.tabHidden(),
  );
  protected readonly turnMs = computed(() => (this.still() ? 0 : TURN_MS));

  protected go(to: number): void {
    const from = this.current();
    if (to === from) {
      return;
    }
    const side = -(Math.sign(awayFrom(from, to, this.slots().length)) || 1);
    this.leaving.set({ index: from, side });
    this.index.set(to);
  }

  /** A slide that has left goes back to wait on the side it is nearest by. */
  protected settle(index: number, event: TransitionEvent): void {
    if (event.propertyName === 'translate' && this.leaving()?.index === index) {
      this.leaving.set(null);
    }
  }

  constructor() {
    const document = inject(DOCUMENT);
    // Where there is nothing to watch with, as under a test DOM, the screen counts as in view.
    const watch =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            ([entry]) => {
              this.inView.set((entry?.intersectionRatio ?? 0) >= 0.5);
            },
            { threshold: [0, 0.5, 1] },
          );
    watch?.observe(this.host);
    const onVisibility = (): void => {
      this.tabHidden.set(document.hidden);
    };
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
      watch?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
    });
    // Read once it stands in the page: the app's own setting is marked on an ancestor.
    afterNextRender(() => {
      this.still.set(prefersStill(this.host));
    });
  }
}
