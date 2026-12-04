import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  viewChild,
} from '@angular/core';
import { IDENTITY_COLOURS, prefersStill } from '@naucto/ui';

const COUNT = 80;
/** A star is one kit pixel. */
const PIXEL = 3;
/** The least time between two frames while nothing scrolls: the stars only twinkle. */
const TWINKLE = 150;
/** What a star is drawn in; null is the page's ink, which most of them take. */
const COLOURS = [null, null, null, IDENTITY_COLOURS[4], IDENTITY_COLOURS[6], IDENTITY_COLOURS[11]];

/**
 * A sky of a few stars over the box its caller gives it, `fixed inset-0` behind a page. The far
 * ones slide less than the near ones as the page scrolls, and a third of them twinkle in held
 * steps. Where motion is reduced they stand still.
 */
@Component({
  selector: 'nc-landing-stars',
  template: '<canvas #canvas class="pixelated block size-full"></canvas>',
  host: { class: 'pointer-events-none block text-ink', 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LandingStarsComponent {
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const view = inject(DOCUMENT).defaultView;
    const destroyed = inject(DestroyRef);
    const stars = Array.from({ length: COUNT }, () => ({
      x: Math.random(),
      y: Math.random(),
      depth: 0.08 + Math.random() * 0.3,
      colour: COLOURS[Math.floor(Math.random() * COLOURS.length)] ?? null,
      twinkles: Math.random() < 0.35,
      phase: Math.random() * Math.PI * 2,
      big: Math.random() < 0.08,
    }));

    afterNextRender(() => {
      const canvas = this.canvas().nativeElement;
      const context = canvas.getContext('2d');
      if (!context || !view) {
        return;
      }
      const still = prefersStill(host);
      const draw = (now: number): void => {
        const width = Math.ceil(host.clientWidth / PIXEL);
        const height = Math.ceil(host.clientHeight / PIXEL);
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        context.clearRect(0, 0, width, height);
        const ink = getComputedStyle(host).color;
        const scrolled = still ? 0 : view.scrollY / PIXEL;
        for (const star of stars) {
          const x = Math.floor(star.x * width);
          const slid = star.y * height - scrolled * star.depth;
          const y = Math.floor(((slid % height) + height) % height);
          const glow =
            star.twinkles && !still ? 0.675 + 0.325 * Math.sin(now / 700 + star.phase) : 0.8;
          context.globalAlpha = Math.round(glow * 4) / 4;
          context.fillStyle = star.colour ?? ink;
          context.fillRect(x, y, 1, 1);
          if (star.big) {
            context.globalAlpha /= 2;
            context.fillRect(x - 1, y, 3, 1);
            context.fillRect(x, y - 1, 1, 3);
          }
        }
      };

      let frame = 0;
      let drawn = 0;
      let scrolled = true;
      const tick = (now: number): void => {
        frame = requestAnimationFrame(tick);
        if (scrolled || now - drawn >= TWINKLE) {
          scrolled = false;
          drawn = now;
          draw(now);
        }
      };
      const onScroll = (): void => {
        scrolled = true;
      };
      const resized = new ResizeObserver(() => {
        draw(drawn);
      });
      resized.observe(host);
      if (!still) {
        view.addEventListener('scroll', onScroll, { passive: true });
        frame = requestAnimationFrame(tick);
      }
      destroyed.onDestroy(() => {
        resized.disconnect();
        view.removeEventListener('scroll', onScroll);
        cancelAnimationFrame(frame);
      });
    });
  }
}
