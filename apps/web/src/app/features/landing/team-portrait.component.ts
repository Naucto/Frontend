import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  inject,
  input,
  signal,
} from '@angular/core';

import { ditherToPalette } from './pixel-portrait';

/** Cells across the portrait drawn in the palette, as the prototype draws it. */
const CELLS = 32;

/**
 * A member of the team, drawn in the palette over their photo, which shows through while the card
 * that holds it (a `group`) is hovered or has the keyboard's focus. Until the drawing is made, and
 * where the browser cannot make it, the photo shows alone.
 */
@Component({
  selector: 'nc-team-portrait',
  templateUrl: './team-portrait.component.html',
  host: { class: 'relative block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TeamPortraitComponent {
  readonly src = input.required<string>();

  protected readonly drawn = signal<string | null>(null);

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      const url = this.drawn();
      if (url) {
        URL.revokeObjectURL(url);
      }
    });
  }

  protected async draw(photo: HTMLImageElement): Promise<void> {
    if (this.drawn() || typeof OffscreenCanvas === 'undefined') {
      return;
    }
    const canvas = new OffscreenCanvas(CELLS, CELLS);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) {
      return;
    }
    context.drawImage(photo, 0, 0, CELLS, CELLS);
    const image = context.getImageData(0, 0, CELLS, CELLS);
    ditherToPalette(image.data, CELLS);
    context.putImageData(image, 0, 0);
    const png = await canvas.convertToBlob({ type: 'image/png' });
    this.drawn.set(URL.createObjectURL(png));
  }
}
