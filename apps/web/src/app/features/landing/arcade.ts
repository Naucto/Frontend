import { IDENTITY_COLOURS } from '@naucto/ui';

/** A game that plays itself on a field of console pixels, `width` by `height`. */
export interface ArcadeGame {
  /** Moves the game on by that many seconds. */
  step(seconds: number): void;
  /** Draws it on a cleared field; `ink` is what a neutral piece is drawn in. */
  draw(context: CanvasRenderingContext2D, ink: string): void;
}

const clamp = (value: number, low: number, high: number): number =>
  Math.max(low, Math.min(high, value));

const PADDLE = 8;
const THICK = 2;
const BALL = 2;

/**
 * Two paddles and a ball. Each paddle follows the ball when it comes its way, at a pace drawn
 * anew every time the other one returns it: sometimes too slow, which is how a rally ends.
 */
export function rally(width: number, height: number, random = Math.random): ArcadeGame {
  const between = (low: number, high: number): number => low + random() * (high - low);
  const ball = { x: 0, y: 0, vx: 0, vy: 0 };
  const paddles: [number, number] = [(height - PADDLE) / 2, (height - PADDLE) / 2];
  const pace: [number, number] = [0, 0];
  const serve = (): void => {
    ball.x = width / 2;
    ball.y = between(4, height - 6);
    ball.vx = (random() < 0.5 ? -1 : 1) * between(40, 56);
    ball.vy = between(-30, 30);
    pace[0] = between(14, 34);
    pace[1] = between(14, 34);
  };
  /** Sends the ball back from the paddle of that side, or serves again once it is well past. */
  const meet = (side: 0 | 1, past: number): void => {
    const paddle = paddles[side];
    if (ball.y + BALL >= paddle && ball.y <= paddle + PADDLE) {
      ball.x = side ? width - THICK - BALL : THICK;
      ball.vx = (side ? -1 : 1) * Math.min(70, Math.abs(ball.vx) * between(0.95, 1.1));
      ball.vy = clamp((ball.y - paddle - PADDLE / 2 + 1) * between(5, 9), -42, 42);
      pace[side ? 0 : 1] = between(14, 34);
    } else if (past > 6) {
      serve();
    }
  };
  serve();
  return {
    step(seconds): void {
      ball.x += ball.vx * seconds;
      ball.y += ball.vy * seconds;
      if (ball.y < 0 || ball.y > height - BALL) {
        ball.y = clamp(ball.y, 0, height - BALL);
        ball.vy = -ball.vy;
      }
      for (const side of [0, 1] as const) {
        const coming = side ? ball.vx > 0 : ball.vx < 0;
        const target = coming ? ball.y - PADDLE / 2 : (height - PADDLE) / 2;
        const reach = pace[side] * (coming ? 1 : 0.4) * seconds;
        paddles[side] = clamp(
          paddles[side] + clamp(target - paddles[side], -reach, reach),
          0,
          height - PADDLE,
        );
      }
      if (ball.vx < 0 && ball.x < THICK) {
        meet(0, -ball.x);
      } else if (ball.vx > 0 && ball.x > width - THICK - BALL) {
        meet(1, ball.x - width);
      }
    },
    draw(context, ink): void {
      context.fillStyle = ink;
      context.globalAlpha = 0.4;
      for (let y = 0; y < height; y += 4) {
        context.fillRect(Math.floor(width / 2), y, 1, 2);
      }
      context.globalAlpha = 1;
      context.fillRect(0, Math.round(paddles[0]), THICK, PADDLE);
      context.fillRect(width - THICK, Math.round(paddles[1]), THICK, PADDLE);
      context.fillRect(Math.round(ball.x), Math.round(ball.y), BALL, BALL);
    },
  };
}

interface Cell {
  x: number;
  y: number;
}

/** The side of a cell of the snake's grid, the room between two cells included. */
const GRID = 4;
const STEPS_A_SECOND = 9;
const SHORTEST = 10;
const LONGEST = 36;
const [APPLE, HEAD, BODY] = [IDENTITY_COLOURS[7], IDENTITY_COLOURS[12], IDENTITY_COLOURS[13]];

/**
 * A snake after an apple. It takes the turn that brings it nearest, never onto itself, and the
 * field has no walls: what leaves by one side comes back by the other. Caught in its own coils,
 * it starts over from its head.
 */
export function snake(width: number, height: number, random = Math.random): ArcadeGame {
  const columns = Math.max(1, Math.floor(width / GRID));
  const rows = Math.max(1, Math.floor(height / GRID));
  const wrap = (cell: Cell): Cell => ({
    x: (cell.x + columns) % columns,
    y: (cell.y + rows) % rows,
  });
  const body: Cell[] = Array.from({ length: SHORTEST }, (_, i) =>
    wrap({ x: Math.floor(columns * 0.15) - i, y: Math.floor(rows / 2) }),
  );
  let heading: Cell = { x: 1, y: 0 };
  let apple: Cell = { x: 0, y: 0 };
  let growing = 0;
  let owed = 0;
  const drop = (): void => {
    apple = { x: Math.floor(random() * columns), y: Math.floor(random() * rows) };
  };
  const advance = (): void => {
    const head = body[0] ?? apple;
    const taken = new Set(body.map((cell) => `${String(cell.x)},${String(cell.y)}`));
    const far = (turn: Cell): number => {
      const next = wrap({ x: head.x + turn.x, y: head.y + turn.y });
      return Math.abs(next.x - apple.x) + Math.abs(next.y - apple.y);
    };
    const turns = [
      { x: 1, y: 0 },
      { x: -1, y: 0 },
      { x: 0, y: 1 },
      { x: 0, y: -1 },
    ]
      .filter((turn) => turn.x !== -heading.x || turn.y !== -heading.y)
      .filter((turn) => {
        const next = wrap({ x: head.x + turn.x, y: head.y + turn.y });
        return !taken.has(`${String(next.x)},${String(next.y)}`);
      })
      .sort((a, b) => far(a) - far(b));
    if (!turns.length) {
      body.length = 1;
      growing = SHORTEST - 1;
    }
    heading = turns[0] ?? heading;
    const next = wrap({ x: head.x + heading.x, y: head.y + heading.y });
    body.unshift(next);
    if (next.x === apple.x && next.y === apple.y) {
      growing += 3;
      drop();
    }
    if (growing > 0 && body.length <= LONGEST) {
      growing--;
    } else {
      body.pop();
    }
  };
  drop();
  return {
    step(seconds): void {
      owed += seconds * STEPS_A_SECOND;
      for (; owed >= 1; owed--) {
        advance();
      }
    },
    draw(context): void {
      context.fillStyle = APPLE;
      context.fillRect(apple.x * GRID, apple.y * GRID, GRID - 1, GRID - 1);
      body.forEach((cell, i) => {
        context.fillStyle = i ? BODY : HEAD;
        context.fillRect(cell.x * GRID, cell.y * GRID, GRID - 1, GRID - 1);
      });
    },
  };
}
