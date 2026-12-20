import type { ElementRef } from '@angular/core';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  model,
  viewChild,
} from '@angular/core';
import { ChipComponent, IconComponent } from '@naucto/ui';

import { type FrameWindow, movedWindow, type PictureSize } from './frame-window';

/** How far an arrow key moves the window, in pixels of the picture; ten times that with Shift. */
const KEY_STEP = 1;

const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/**
 * A picture shown whole in a box of the game screen's shape, the 5:4 window that is kept drawn on
 * it and what falls outside dimmed. The window is moved by dragging it or with the arrow keys.
 * The picture itself (an image, a video) is projected and fills the fitted box.
 */
@Component({
  selector: 'nc-crop-stage',
  imports: [ChipComponent, IconComponent],
  templateUrl: './crop-stage.component.html',
  host: { class: 'relative block aspect-video overflow-hidden' },
  // The foot a shelf hides under the author's band, in the kit's dither rather than a hatch.
  styles: `
    .band {
      background: var(--nc-scrim);
      mask-image: var(--nc-dither-50);
      mask-size: 12px 12px;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CropStageComponent {
  readonly picture = input.required<PictureSize>();
  readonly window = model.required<FrameWindow>();
  /** Dither the foot of the window that a shelf covers with the author's band. */
  readonly band = input(false, { transform: booleanAttribute });
  /** What the window is called to a screen reader, with how to move it. */
  readonly label = input.required<string>();

  private readonly fit = viewChild<ElementRef<HTMLElement>>('fit');
  private from: { x: number; y: number; window: FrameWindow } | null = null;

  /** The picture fitted whole in the 16:9 stage, in percent of the stage. */
  protected readonly box = computed(() => {
    const ratio = this.picture().width / this.picture().height;
    const stage = 16 / 9;
    if (ratio > stage) {
      const height = (stage / ratio) * 100;
      return { left: 0, top: (100 - height) / 2, width: 100, height };
    }
    const width = (ratio / stage) * 100;
    return { left: (100 - width) / 2, top: 0, width, height: 100 };
  });

  /** The window in percent of the picture. */
  protected readonly kept = computed(() => {
    const { width, height } = this.picture();
    const window = this.window();
    return {
      left: (window.x / width) * 100,
      top: (window.y / height) * 100,
      width: (window.width / width) * 100,
      height: (window.height / height) * 100,
    };
  });

  protected down(event: PointerEvent): void {
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    this.from = { x: event.clientX, y: event.clientY, window: this.window() };
  }

  protected move(event: PointerEvent): void {
    const fit = this.fit()?.nativeElement;
    if (!this.from || !fit) {
      return;
    }
    const scale = this.picture().width / fit.clientWidth;
    this.window.set(
      movedWindow(
        this.from.window,
        { x: (event.clientX - this.from.x) * scale, y: (event.clientY - this.from.y) * scale },
        this.picture(),
      ),
    );
  }

  protected up(): void {
    this.from = null;
  }

  protected key(event: KeyboardEvent): void {
    const arrow = ARROWS[event.key];
    if (!arrow) {
      return;
    }
    event.preventDefault();
    const step = event.shiftKey ? KEY_STEP * 10 : KEY_STEP;
    this.window.set(
      movedWindow(this.window(), { x: arrow.x * step, y: arrow.y * step }, this.picture()),
    );
  }
}
