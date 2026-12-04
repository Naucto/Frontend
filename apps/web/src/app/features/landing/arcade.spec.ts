import { describe, expect, it } from 'vitest';

import { type ArcadeGame, rally, snake } from './arcade';

/** A random source that gives the same run every time. */
function seeded(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

interface Painted {
  x: number;
  y: number;
  width: number;
  height: number;
  colour: string;
}

/** What a game paints in one frame, as the rectangles it fills. */
function frame(game: ArcadeGame): Painted[] {
  const painted: Painted[] = [];
  const context = {
    fillStyle: '',
    globalAlpha: 1,
    fillRect(x: number, y: number, width: number, height: number): void {
      painted.push({ x, y, width, height, colour: this.fillStyle });
    },
  };
  game.draw(context as unknown as CanvasRenderingContext2D, 'ink');
  return painted;
}

describe('rally', () => {
  it('keeps the paddles on the field and the ball between floor and ceiling', () => {
    const game = rally(100, 32, seeded(7));
    for (let step = 0; step < 1500; step++) {
      game.step(1 / 60);
      for (const piece of frame(game)) {
        expect(piece.y).toBeGreaterThanOrEqual(0);
        expect(piece.y + piece.height).toBeLessThanOrEqual(32);
      }
    }
  });

  it('serves again once the ball is lost, so it never leaves for good', () => {
    const game = rally(100, 32, seeded(3));
    for (let step = 0; step < 1500; step++) {
      game.step(1 / 60);
      const ball = frame(game).at(-1);
      expect(ball?.x).toBeGreaterThan(-12);
      expect(ball?.x).toBeLessThan(112);
    }
  });
});

describe('snake', () => {
  it('stays on the field and never lies on itself', () => {
    const game = snake(120, 16, seeded(11));
    for (let step = 0; step < 600; step++) {
      game.step(1 / 9);
      const [, ...body] = frame(game);
      const cells = body.map((cell) => `${String(cell.x)},${String(cell.y)}`);
      expect(new Set(cells).size).toBe(cells.length);
      for (const cell of body) {
        expect(cell.x).toBeGreaterThanOrEqual(0);
        expect(cell.x).toBeLessThan(120);
        expect(cell.y).toBeGreaterThanOrEqual(0);
        expect(cell.y).toBeLessThan(16);
      }
    }
  });

  it('grows by eating, never past its longest', () => {
    const game = snake(120, 16, seeded(5));
    const lengths = new Set<number>();
    for (let step = 0; step < 1500; step++) {
      game.step(1 / 9);
      lengths.add(frame(game).length - 1);
    }
    expect(Math.max(...lengths)).toBeGreaterThan(10);
    expect(Math.max(...lengths)).toBeLessThanOrEqual(36);
  });
});
