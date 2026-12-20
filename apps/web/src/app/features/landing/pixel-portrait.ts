import { BAYER_8, IDENTITY_COLOURS } from '@naucto/ui';

/** How far the ordered dither pushes a channel either way, out of 255. */
const SPREAD = 56;

const PALETTE = IDENTITY_COLOURS.map((hex) =>
  [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)),
);

/**
 * Turns RGBA pixels, `width` to a row, into the palette's colours in place: each pixel is nudged
 * by its cell of the ordered dither, then takes the palette colour nearest to it as the eye
 * weighs the three channels. What comes out is opaque.
 */
export function ditherToPalette(pixels: Uint8ClampedArray, width: number): void {
  for (let at = 0; at < pixels.length; at += 4) {
    const x = (at / 4) % width;
    const y = Math.floor(at / 4 / width);
    const nudge = ((BAYER_8[y % 8]?.[x % 8] ?? 0) / 64 - 0.5) * SPREAD;
    const red = (pixels[at] ?? 0) + nudge;
    const green = (pixels[at + 1] ?? 0) + nudge;
    const blue = (pixels[at + 2] ?? 0) + nudge;
    let nearest = PALETTE[0] ?? [0, 0, 0];
    let best = Number.POSITIVE_INFINITY;
    for (const colour of PALETTE) {
      const [paletteRed = 0, paletteGreen = 0, paletteBlue = 0] = colour;
      const distance =
        (paletteRed - red) ** 2 * 0.3 +
        (paletteGreen - green) ** 2 * 0.59 +
        (paletteBlue - blue) ** 2 * 0.11;
      if (distance < best) {
        best = distance;
        nearest = colour;
      }
    }
    pixels.set([...nearest, 255], at);
  }
}
