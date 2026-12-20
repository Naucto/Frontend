import { describe, expect, it } from 'vitest';

import { blankGame } from './blank-game';
import { computeSizeReport } from './size';

describe('the size of a game', () => {
  it('counts a sprite pixel as one byte, however many bytes the document stores it in', () => {
    const game = blankGame();
    const before = computeSizeReport(game);
    const sheet = game.sheets[0]!;
    for (let y = 0; y < 64; y++) {
      for (let x = 0; x < 64; x++) {
        sheet.setPixel(x, y, 7);
      }
    }
    const after = computeSizeReport(game);

    expect(after.sprites - before.sprites).toBe(64 * 64);
    expect(after.total).toBe(after.code + after.sprites + after.map + after.sound);
    // Each pixel is an entry of its own in the document: what the server caps weighs far more.
    expect(after.encoded - before.encoded).toBeGreaterThan(5 * 64 * 64);
  });

  it('stays the same when art is painted over, while the stored document grows', () => {
    const game = blankGame();
    const sheet = game.sheets[0]!;
    sheet.setPixel(0, 0, 1);
    const first = computeSizeReport(game);
    for (let colour = 2; colour < 16; colour++) {
      sheet.setPixel(0, 0, colour);
    }
    const repainted = computeSizeReport(game);

    expect(repainted.total).toBe(first.total);
    expect(repainted.encoded).toBeGreaterThan(first.encoded);
  });
});
