import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { prefersStill } from '@naucto/ui';

import { type ArcadeGame, rally, snake } from './arcade';

const GAMES = { rally, snake };
/** A console pixel of the field is drawn one kit pixel wide. */
const PIXEL = 3;

/**
 * A small game playing itself behind the page, on the box its caller gives it. It runs only
 * while it is on screen, starts over when its box changes size, and where motion is reduced it
 * draws nothing at all.
 */
@Component({
  selector: 'nc-landing-arcade',
  template: '<canvas #canvas class="pixelated block size-full"></canvas>',
  host: { class: 'pointer-events-none block text-ink', 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LandingArcadeComponent {
  readonly game = input.required<keyof typeof GAMES>();

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const destroyed = inject(DestroyRef);
    afterNextRender(() => {
      const canvas = this.canvas().nativeElement;
      const context = canvas.getContext('2d');
      if (!context || prefersStill(host) || typeof IntersectionObserver === 'undefined') {
        return;
      }
      let playing: ArcadeGame | null = null;
      let ink = '';
      let frame = 0;
      let drawn = 0;
      const tick = (now: number): void => {
        frame = requestAnimationFrame(tick);
        const width = Math.floor(host.clientWidth / PIXEL);
        const height = Math.floor(host.clientHeight / PIXEL);
        if (!playing || canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
          playing = GAMES[this.game()](width, height);
        }
        // A frame that comes late counts for a twentieth of a second at most, so nothing jumps.
        playing.step(Math.min(0.05, (now - drawn) / 1000));
        drawn = now;
        context.clearRect(0, 0, width, height);
        playing.draw(context, ink);
      };
      const watch = new IntersectionObserver(([entry]) => {
        cancelAnimationFrame(frame);
        if (entry?.isIntersecting) {
          ink = getComputedStyle(host).color;
          drawn = performance.now();
          frame = requestAnimationFrame(tick);
        }
      });
      watch.observe(host);
      destroyed.onDestroy(() => {
        watch.disconnect();
        cancelAnimationFrame(frame);
      });
    });
  }
}
