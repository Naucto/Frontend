export interface Pt {
  x: number;
  y: number;
}

export interface Rect extends Pt {
  w: number;
  h: number;
}

/** The smallest rectangle covering both points, both included. */
export function spanning(from: Pt, to: Pt): Rect {
  return {
    x: Math.min(from.x, to.x),
    y: Math.min(from.y, to.y),
    w: Math.abs(from.x - to.x) + 1,
    h: Math.abs(from.y - to.y) + 1,
  };
}

/** Whether `point` lies in `rect`, whose right and bottom edges are exclusive. */
export function withinBounds(rect: Rect, point: Pt): boolean {
  return (
    point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.w && point.y < rect.y + rect.h
  );
}

/** The arrow keys a keyboard cursor answers to, and which way each goes. */
export const CURSOR_KEYS = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
} as const satisfies Record<string, Pt>;

/** The direction an arrow key moves a cursor, or null for any other key. */
export const cursorKey = (key: string): Pt | null =>
  (CURSOR_KEYS as Readonly<Record<string, Pt>>)[key] ?? null;

/**
 * Where a keyboard cursor goes from `cell` on an arrow key, kept inside `bounds`. One cell at a
 * time, or with `jump` to the start of the next tile that way: from inside a tile, left lands on
 * that tile's own first cell, so a press always reaches a tile's corner before leaving it.
 */
export function stepCell(cell: Pt, direction: Pt, bounds: Rect, jump = false, tile = 8): Pt {
  const along = (at: number, delta: number): number => {
    if (!jump || delta === 0) {
      return at + delta;
    }
    return delta > 0 ? (Math.floor(at / tile) + 1) * tile : Math.ceil(at / tile) * tile - tile;
  };
  const clamp = (value: number, start: number, size: number): number =>
    Math.max(start, Math.min(start + size - 1, value));
  return {
    x: clamp(along(cell.x, direction.x), bounds.x, bounds.w),
    y: clamp(along(cell.y, direction.y), bounds.y, bounds.h),
  };
}

/** Bresenham line, inclusive of both ends. */
export function linePoints(from: Pt, to: Pt): Pt[] {
  const out: Pt[] = [];
  let { x: x0, y: y0 } = from;
  const { x: x1, y: y1 } = to;
  const dx = Math.abs(x1 - x0);
  const dy = -Math.abs(y1 - y0);
  const sx = x0 < x1 ? 1 : -1;
  const sy = y0 < y1 ? 1 : -1;
  let err = dx + dy;
  for (;;) {
    out.push({ x: x0, y: y0 });
    if (x0 === x1 && y0 === y1) {
      break;
    }
    const e2 = 2 * err;
    if (e2 >= dy) {
      err += dy;
      x0 += sx;
    }
    if (e2 <= dx) {
      err += dx;
      y0 += sy;
    }
  }
  return out;
}

/** Rectangle outline (or filled) between two corners, inclusive. */
export function rectPoints(from: Pt, to: Pt, filled = false): Pt[] {
  const x0 = Math.min(from.x, to.x);
  const x1 = Math.max(from.x, to.x);
  const y0 = Math.min(from.y, to.y);
  const y1 = Math.max(from.y, to.y);
  const out: Pt[] = [];
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      if (filled || x === x0 || x === x1 || y === y0 || y === y1) {
        out.push({ x, y });
      }
    }
  }
  return out;
}

/**
 * Ellipse outline inscribed in the rectangle between two corners, rasterised on integer steps so
 * it stays closed and symmetric; a box too thin to hold a curve falls back to the rectangle's
 * outline.
 */
export function ellipsePoints(from: Pt, to: Pt): Pt[] {
  let x0 = Math.min(from.x, to.x);
  let x1 = Math.max(from.x, to.x);
  let y0 = Math.min(from.y, to.y);
  let y1 = Math.max(from.y, to.y);
  if (x1 - x0 < 2 || y1 - y0 < 2) {
    return rectPoints(from, to);
  }
  const set = new Set<string>();
  const out: Pt[] = [];
  const push = (x: number, y: number): void => {
    const key = `${String(x)},${String(y)}`;
    if (!set.has(key)) {
      set.add(key);
      out.push({ x, y });
    }
  };
  // Zingl's plotEllipseRect: an error-driven walk of one quadrant, mirrored into the other three.
  const width = x1 - x0;
  const height = y1 - y0;
  const odd = height & 1;
  let dx = 4 * (1 - width) * height * height;
  let dy = 4 * (odd + 1) * width * width;
  let err = dx + dy + odd * width * width;
  const stepY = 8 * width * width;
  const stepX = 8 * height * height;
  y0 += (height + 1) >> 1;
  y1 = y0 - odd;
  do {
    push(x1, y0);
    push(x0, y0);
    push(x0, y1);
    push(x1, y1);
    const e2 = 2 * err;
    if (e2 <= dy) {
      y0++;
      y1--;
      dy += stepY;
      err += dy;
    }
    if (e2 >= dx || 2 * err > dy) {
      x0++;
      x1--;
      dx += stepX;
      err += dx;
    }
  } while (x0 <= x1);
  while (y0 - y1 <= height) {
    push(x0 - 1, y0);
    push(x1 + 1, y0++);
    push(x0 - 1, y1);
    push(x1 + 1, y1--);
  }
  return out;
}

/**
 * 4-connected flood fill inside a width×height region; returns the points to paint. A cell is
 * marked when pushed, so the index stack never holds more cells than the region has.
 */
export function floodFill(
  get: (x: number, y: number) => number,
  start: Pt,
  width: number,
  height: number,
): Pt[] {
  if (start.x < 0 || start.y < 0 || start.x >= width || start.y >= height) {
    return [];
  }
  const target = get(start.x, start.y);
  const seen = new Uint8Array(width * height);
  const stack = new Int32Array(width * height);
  const out: Pt[] = [];
  let top = 0;
  stack[top++] = start.y * width + start.x;
  seen[start.y * width + start.x] = 1;
  const visit = (i: number): void => {
    if (!seen[i]) {
      seen[i] = 1;
      stack[top++] = i;
    }
  };
  while (top > 0) {
    const i = stack[--top] ?? 0;
    const x = i % width;
    const y = (i - x) / width;
    if (get(x, y) !== target) {
      continue;
    }
    out.push({ x, y });
    if (x + 1 < width) {
      visit(i + 1);
    }
    if (x > 0) {
      visit(i - 1);
    }
    if (y + 1 < height) {
      visit(i + width);
    }
    if (y > 0) {
      visit(i - width);
    }
  }
  return out;
}

/**
 * One tile of the check, kept per size and colour pair.
 *
 * The board is two colours repeating on a fixed grid, which is what a pattern is: the browser
 * repeats it from a single fill, where naming each square costs a call per square of the surface.
 */
const TILES = new Map<string, HTMLCanvasElement>();

function checkerTile(cell: number, background: string, foreground: string): HTMLCanvasElement {
  const key = `${String(cell)}|${background}|${foreground}`;
  const cached = TILES.get(key);
  if (cached) {
    return cached;
  }
  const tile = document.createElement('canvas');
  tile.width = cell * 2;
  tile.height = cell * 2;
  const tctx = tile.getContext('2d');
  if (tctx) {
    tctx.fillStyle = background;
    tctx.fillRect(0, 0, cell * 2, cell * 2);
    tctx.fillStyle = foreground;
    tctx.fillRect(0, 0, cell, cell);
    tctx.fillRect(cell, cell, cell, cell);
  }
  TILES.set(key, tile);
  return tile;
}

/**
 * Paint a checkerboard (transparent indicator) on a 2d context.
 *
 * Anchored to the current origin, so a caller that has translated gets the board lined up with
 * what it translated to rather than with the canvas.
 */
export function checkerboard(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  cell: number,
  background: string,
  foreground: string,
): void {
  const pattern =
    cell > 0 ? ctx.createPattern(checkerTile(cell, background, foreground), 'repeat') : null;
  if (!pattern) {
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, width, height);
    return;
  }
  ctx.fillStyle = pattern;
  ctx.fillRect(0, 0, width, height);
}

export function cssVar(el: Element, name: string): string {
  return getComputedStyle(el).getPropertyValue(name).trim();
}
