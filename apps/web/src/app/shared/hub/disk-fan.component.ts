import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  Injector,
  input,
  model,
  output,
  signal,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ChipComponent, formatCompact, PagerComponent } from '@naucto/ui';

import { ThemeService } from '../../core/theme/theme.service';
import { diskStyleFor } from '../game-card/disk-style';
import { FloppyComponent } from '../game-card/floppy.component';
import { CarouselHoldDirective } from './carousel-hold.directive';
import { TURN_MS } from './hero';
import { diskLabel, type HubGame } from './hub-game';

/** How far a drag travels to move the fan by one disk. */
const DRAG_PER_DISK = 80;
/** A wheel moves the fan once it has turned this far, and then not again for a while. */
const WHEEL_STEP = 40;
const WHEEL_LOCK = 440;
/** Wheel events further apart than this are two gestures, not one. */
const WHEEL_GAP = 220;

interface Swipe {
  x: number;
  y: number;
  from: number;
  id: number;
  mouse: boolean;
  axis: 'x' | 'y' | null;
}

/**
 * A few featured games as a fan of disks over the pager that turns it: the hero of the hub and of
 * the landing. The fan is moved by the wheel, a drag, the arrow keys, Home and End, its dots, or by
 * pressing a disk behind; the disk in front shows its Play under the pointer and the keyboard, and
 * pressing it is `picked`. What is read to a screen reader is one status line.
 *
 * It sits inside an `ncCarouselHold`, which says when it holds still. Its geometry is the caller's,
 * as custom properties: the fan's box (`--fan-w`, `--fan-h`), a disk's width and its top
 * (`--fan-disk`, `--fan-top`), and how far each step from the front moves a disk aside and up
 * (`--fan-x`, `--fan-y`).
 */
@Component({
  selector: 'nc-disk-fan',
  imports: [TranslocoDirective, ChipComponent, FloppyComponent, PagerComponent],
  templateUrl: './disk-fan.component.html',
  host: {
    class: 'grid min-w-0 justify-items-center gap-[18px]',
    '(keydown)': 'onKey($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiskFanComponent {
  readonly games = input.required<readonly HubGame[]>();
  /** The disk in front, from 0. */
  readonly index = model(0);
  /**
   * The turn waits for the caller, who moves the fan on itself: the clip of the game in front
   * plays to its end.
   */
  readonly waiting = input(false);
  /** The disk in front was pressed. */
  readonly picked = output<HubGame>();

  protected readonly current = computed(() =>
    Math.max(0, Math.min(this.index(), this.games().length - 1)),
  );
  protected readonly game = computed(() => this.games()[this.current()]);
  protected readonly names = computed(() => this.games().map((game) => game.name));
  protected readonly formatCompact = formatCompact;
  protected readonly diskLabel = diskLabel;

  /** Each disk by how far it is from the front: fanned out, smaller, dimmer. */
  protected readonly cards = computed(() =>
    this.games().map((game, i) => {
      const offset = i - this.current();
      const far = Math.abs(offset);
      const side = Math.sign(offset);
      return {
        game,
        disk: diskStyleFor(game),
        front: offset === 0,
        z: 10 - far,
        transform: `translate(calc(var(--fan-x) * ${String(side * far)}), calc(var(--fan-y) * ${String(-far)})) rotate(${String(side * far * 6)}deg) scale(${(1 - far * 0.14).toFixed(3)})`,
        opacity: offset ? Math.max(0.45, 1 - far * 0.18) : 1,
        filter: `brightness(${String(Math.max(0.3, 1 - far * 0.24))}) saturate(${String(Math.max(0.4, 1 - far * 0.2))})`,
      };
    }),
  );

  private readonly theme = inject(ThemeService);
  /** The fan turns on its own, unless motion is asked to stay still. */
  protected readonly turnMs = computed(() => (this.theme.still() ? 0 : TURN_MS));
  /** Someone is reading it, nobody can see it, or its pause button stopped it. */
  protected readonly hold = inject(CarouselHoldDirective);
  /** The disk the keyboard reached, which shows its Play as the pointer's does. */
  protected readonly keyed = signal<string | null>(null);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly injector = inject(Injector);
  private swipe: Swipe | null = null;
  private swiped = false;
  private wheel = { turned: 0, at: 0, lockedUntil: 0 };

  protected go(index: number): void {
    this.index.set(Math.max(0, Math.min(this.games().length - 1, index)));
  }

  protected pick(index: number, game: HubGame): void {
    if (index === this.current()) {
      this.picked.emit(game);
    } else {
      this.go(index);
    }
  }

  protected onFocus(event: FocusEvent, game: HubGame): void {
    this.keyed.set((event.target as Element).matches(':focus-visible') ? game.id : null);
  }

  protected onKey(event: KeyboardEvent): void {
    const to: Record<string, number> = {
      ArrowRight: this.current() + 1,
      ArrowDown: this.current() + 1,
      ArrowLeft: this.current() - 1,
      ArrowUp: this.current() - 1,
      Home: 0,
      End: this.games().length - 1,
    };
    const index = to[event.key];
    if (index === undefined) {
      return;
    }
    event.preventDefault();
    this.go(index);
    // The focus follows the disk in front, or it would stay on one gone behind.
    if ((event.target as Element).matches('[data-disk]')) {
      afterNextRender(
        () => {
          this.host.querySelector<HTMLElement>('[data-disk][tabindex="0"]')?.focus();
        },
        { injector: this.injector },
      );
    }
  }

  protected onWheel(event: WheelEvent): void {
    const turn = Math.abs(event.deltaY) >= Math.abs(event.deltaX) ? event.deltaY : event.deltaX;
    if (!turn) {
      return;
    }
    const direction = Math.sign(turn);
    const now = performance.now();
    const locked = now < this.wheel.lockedUntil;
    const atEnd =
      (direction < 0 && this.current() === 0) ||
      (direction > 0 && this.current() === this.games().length - 1);
    // Past either end the wheel is the page's again, but not on the tail of the turn that got there.
    if (atEnd && !locked) {
      return;
    }
    event.preventDefault();
    if (locked) {
      return;
    }
    if (now - this.wheel.at > WHEEL_GAP) {
      this.wheel.turned = 0;
    }
    this.wheel.at = now;
    this.wheel.turned += turn;
    if (Math.abs(this.wheel.turned) >= WHEEL_STEP) {
      this.wheel.turned = 0;
      this.wheel.lockedUntil = now + WHEEL_LOCK;
      this.go(this.current() + direction);
    }
  }

  protected down(event: PointerEvent): void {
    if (event.pointerType !== 'mouse' || event.button === 0) {
      this.swipe = {
        x: event.clientX,
        y: event.clientY,
        from: event.clientX,
        id: event.pointerId,
        mouse: event.pointerType === 'mouse',
        axis: null,
      };
    }
  }

  protected move(event: PointerEvent): void {
    const swipe = this.swipe;
    if (!swipe) {
      return;
    }
    if (!swipe.axis) {
      const dx = event.clientX - swipe.x;
      const dy = event.clientY - swipe.y;
      if (Math.abs(dx) < (swipe.mouse ? 5 : 8) && Math.abs(dy) < 8) {
        return;
      }
      swipe.axis = swipe.mouse || Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (swipe.axis === 'x') {
        (event.currentTarget as HTMLElement).setPointerCapture(swipe.id);
        this.hold.dragging.set(true);
      }
    }
    const travelled = event.clientX - swipe.from;
    if (swipe.axis === 'x' && Math.abs(travelled) >= DRAG_PER_DISK) {
      swipe.from += Math.sign(travelled) * DRAG_PER_DISK;
      this.go(this.current() - Math.sign(travelled));
    }
  }

  protected up(): void {
    if (this.swipe?.axis === 'x') {
      // The click that ends a drag is not a press on the disk under it.
      this.swiped = true;
      setTimeout(() => {
        this.swiped = false;
      });
    }
    this.swipe = null;
    this.hold.dragging.set(false);
  }

  constructor() {
    const host = this.host;
    const onClick = (event: MouseEvent): void => {
      if (this.swiped) {
        this.swiped = false;
        event.preventDefault();
        event.stopPropagation();
      }
    };
    host.addEventListener('click', onClick, true);
    inject(DestroyRef).onDestroy(() => {
      host.removeEventListener('click', onClick, true);
    });
  }
}
