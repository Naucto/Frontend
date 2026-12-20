import { IDENTITY_COLOURS } from '@naucto/ui';
import { describe, expect, it } from 'vitest';

import { ditherToPalette } from './pixel-portrait';

const hexOf = (pixels: Uint8ClampedArray, at: number): string =>
  `#${[...pixels.slice(at, at + 3)].map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;

describe('ditherToPalette', () => {
  it('leaves only palette colours, opaque', () => {
    const pixels = new Uint8ClampedArray(16 * 16 * 4);
    for (let at = 0; at < pixels.length; at += 4) {
      pixels.set([(at * 7) % 256, (at * 13) % 256, (at * 29) % 256, 90], at);
    }

    ditherToPalette(pixels, 16);

    for (let at = 0; at < pixels.length; at += 4) {
      expect(IDENTITY_COLOURS).toContain(hexOf(pixels, at));
      expect(pixels[at + 3]).toBe(255);
    }
  });

  it('keeps a palette colour that the dither cannot push to another', () => {
    const pixels = new Uint8ClampedArray(8 * 8 * 4);
    for (let at = 0; at < pixels.length; at += 4) {
      pixels.set([0xff, 0xd1, 0x00, 255], at);
    }

    ditherToPalette(pixels, 8);

    for (let at = 0; at < pixels.length; at += 4) {
      expect(hexOf(pixels, at)).toBe('#ffd100');
    }
  });

  it('mixes the two nearest colours across a middle tone', () => {
    const pixels = new Uint8ClampedArray(8 * 8 * 4);
    for (let at = 0; at < pixels.length; at += 4) {
      pixels.set([0x88, 0x8a, 0x8d, 255], at);
    }

    ditherToPalette(pixels, 8);

    const found = new Set<string>();
    for (let at = 0; at < pixels.length; at += 4) {
      found.add(hexOf(pixels, at));
    }
    expect(found.size).toBeGreaterThan(1);
  });
});
