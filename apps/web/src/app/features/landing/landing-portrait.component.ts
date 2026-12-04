import {
  ChangeDetectionStrategy,
  Component,
  type ElementRef,
  input,
  viewChild,
} from '@angular/core';
import { BUBBLEGUM_16, hexToRgb } from '@naucto/engine';
import { BAYER_8 } from '@naucto/ui';

/** A portrait is drawn this many console pixels a side. */
const SIDE = 32;
/** How far the dither pushes a channel either way before the nearest colour is taken. */
const SPREAD = 56;
const PALETTE = BUBBLEGUM_16.map(hexToRgb);

/**
 * Repaints RGBA pixels, `side` a row, in the console's sixteen colours: each takes the nearest
 * one as the eye weighs them, after an ordered dither has pushed it lighter or darker, so a
 * gradient becomes a pattern of two colours and not a band of one.
 */
export function toConsoleColours(data: Uint8ClampedArray, side: number): void {
  for (let at = 0; at < data.length; at += 4) {
    const pixel = at / 4;
    const push =
      ((BAYER_8[Math.floor(pixel / side) & 7]?.[(pixel % side) & 7] ?? 0) / 64 - 0.5) * SPREAD;
    let nearest = PALETTE[0];
    let least = Infinity;
    for (const colour of PALETTE) {
      const distance =
        (colour[0] - (data[at] ?? 0) - push) ** 2 * 0.3 +
        (colour[1] - (data[at + 1] ?? 0) - push) ** 2 * 0.59 +
        (colour[2] - (data[at + 2] ?? 0) - push) ** 2 * 0.11;
      if (distance < least) {
        least = distance;
        nearest = colour;
      }
    }
    data[at] = nearest?.[0] ?? 0;
    data[at + 1] = nearest?.[1] ?? 0;
    data[at + 2] = nearest?.[2] ?? 0;
    data[at + 3] = 255;
  }
}

/**
 * Someone's photograph as the console would draw it, the photograph itself underneath: the link
 * or the button around it is a `group`, and pointing at it or tabbing to it shows the person.
 */
@Component({
  selector: 'nc-landing-portrait',
  templateUrl: './landing-portrait.component.html',
  host: { class: 'relative block aspect-square overflow-hidden bg-raised', 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LandingPortraitComponent {
  readonly src = input.required<string>();

  protected readonly side = SIDE;
  private readonly pixels = viewChild.required<ElementRef<HTMLCanvasElement>>('pixels');

  protected pixelate(event: Event): void {
    const context = this.pixels().nativeElement.getContext('2d', { willReadFrequently: true });
    if (!context) {
      return;
    }
    context.drawImage(event.target as HTMLImageElement, 0, 0, SIDE, SIDE);
    const picture = context.getImageData(0, 0, SIDE, SIDE);
    toConsoleColours(picture.data, SIDE);
    context.putImageData(picture, 0, 0);
  }
}
