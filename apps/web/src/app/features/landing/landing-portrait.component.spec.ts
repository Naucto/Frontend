import { BUBBLEGUM_16, hexToRgb } from '@naucto/engine';
import { describe, expect, it } from 'vitest';

import { toConsoleColours } from './landing-portrait.component';

const PALETTE = new Set(BUBBLEGUM_16.map((colour) => hexToRgb(colour).join(',')));

describe('toConsoleColours', () => {
  it('leaves nothing but the sixteen colours, all opaque', () => {
    const side = 16;
    const data = new Uint8ClampedArray(side * side * 4);
    for (let i = 0; i < data.length; i++) {
      data[i] = (i * 37) % 256;
    }
    toConsoleColours(data, side);
    for (let at = 0; at < data.length; at += 4) {
      expect(
        PALETTE.has(`${String(data[at])},${String(data[at + 1])},${String(data[at + 2])}`),
      ).toBe(true);
      expect(data[at + 3]).toBe(255);
    }
  });

  it('draws a flat grey between two colours as a pattern of both', () => {
    const side = 8;
    const data = new Uint8ClampedArray(side * side * 4).fill(128);
    toConsoleColours(data, side);
    const seen = new Set<string>();
    for (let at = 0; at < data.length; at += 4) {
      seen.add(`${String(data[at])},${String(data[at + 1])},${String(data[at + 2])}`);
    }
    expect(seen.size).toBeGreaterThan(1);
  });
});
