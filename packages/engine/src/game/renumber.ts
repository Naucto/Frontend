import { SPRITE_SIZE } from './keys';
import { matchesCall, skipDead, splitArgs } from './luaScan';
import type { SheetShape } from './Sheet';

/**
 * Old sprite number to new one, for every number that still names a cell.
 *
 * A number missing from it names a cell that is gone. A number equal to itself is left out too —
 * the map only carries what moves, so an empty map means nothing has to be rewritten at all.
 */
export type SpriteRemap = ReadonlyMap<number, number>;

/** A tile of a map with nothing on it. */
const NOTHING = 0;

/** The shape a sheet is, before or after: enough to say where each of its cells sits. */
export type SpriteShape = Pick<SheetShape, 'id' | 'width' | 'height' | 'base'>;
type Shape = SpriteShape;

const cellsOf = (shape: Shape): { cols: number; rows: number } => ({
  cols: shape.width / SPRITE_SIZE,
  rows: shape.height / SPRITE_SIZE,
});

/**
 * What every sprite number becomes when the sheets change shape: pixels keep their position, so the
 * grid re-flows, later sheets shift, and cells outside the new shape are left out.
 */
export function remapSprites(before: readonly Shape[], after: readonly Shape[]): SpriteRemap {
  const now = new Map(after.map((shape) => [shape.id, shape]));
  const moves = new Map<number, number>();
  for (const was of before) {
    const is = now.get(was.id);
    const old = cellsOf(was);
    if (!is) {
      continue;
    }
    const next = cellsOf(is);
    for (let row = 0; row < old.rows; row++) {
      for (let col = 0; col < old.cols; col++) {
        if (col >= next.cols || row >= next.rows) {
          continue;
        }
        const from = was.base + row * old.cols + col;
        const to = is.base + row * next.cols + col;
        if (from !== to) {
          moves.set(from, to);
        }
      }
    }
  }

  return moves;
}

/** Whether a sprite number still names a cell after the change. */
export function survives(
  spriteNumber: number,
  before: readonly Shape[],
  after: readonly Shape[],
): boolean {
  const was = before.find(
    (shape) =>
      spriteNumber >= shape.base &&
      spriteNumber < shape.base + cellsOf(shape).cols * cellsOf(shape).rows,
  );
  if (!was) {
    return false;
  }
  const is = after.find((shape) => shape.id === was.id);
  if (!is) {
    return false;
  }
  const old = cellsOf(was);
  const next = cellsOf(is);
  const local = spriteNumber - was.base;

  return local % old.cols < next.cols && Math.floor(local / old.cols) < next.rows;
}

/** The numbers of one set of sheets, read as the numbers of another. */
export interface Renumbering {
  moves: SpriteRemap;
  /** Whether a number names a cell that is not there any more. */
  gone: (spriteNumber: number) => boolean;
  /** A tile of a map: one whose sprite is gone is left empty. */
  tile: (spriteNumber: number) => number;
  /** A source, with the numbers written in it. */
  text: (source: string) => string;
}

/** Shapes held as they are now: those of a game follow it. */
export const heldShapes = (sheets: readonly Shape[]): Shape[] =>
  sheets.map(({ id, width, height, base }) => ({ id, width, height, base }));

export function renumbering(from: readonly Shape[], to: readonly Shape[]): Renumbering {
  const before = heldShapes(from);
  const after = heldShapes(to);
  const moves = remapSprites(before, after);
  const gone = (spriteNumber: number): boolean =>
    before.some(
      (shape) =>
        spriteNumber >= shape.base &&
        spriteNumber < shape.base + cellsOf(shape).cols * cellsOf(shape).rows,
    ) && !survives(spriteNumber, before, after);

  return {
    moves,
    gone,
    tile: (spriteNumber) => {
      if (spriteNumber === NOTHING) {
        return NOTHING;
      }
      return moves.get(spriteNumber) ?? (gone(spriteNumber) ? NOTHING : spriteNumber);
    },
    text: (source) => (moves.size ? rewriteSpriteNumbers(source, moves).text : source),
  };
}

/** The calls that take a sprite number, and the argument it sits at. */
const CALLS: readonly { name: string; arg: number }[] = [
  { name: 'gfx.draw_sprite', arg: 0 },
  { name: 'sprite', arg: 0 },
  { name: 'map.set', arg: 2 },
  { name: 'map.flag', arg: 0 },
  { name: 'fget', arg: 0 },
];

export interface Rewrite {
  text: string;
  /** Calls whose number was moved to a new one. */
  changed: number;
  /**
   * Calls that name a sprite through an expression known only at run time, so counted rather than
   * rewritten.
   */
  unsure: number;
  /** Where each of those calls starts in the source. */
  unsureAt: number[];
  /** The numbers written out, as they were, and where the call of each starts in the source. */
  written: { at: number; number: number }[];
}

/** An expression that asks for the sheet by its name: its number is right whatever moved. */
const asksByName = (source: string): boolean => /(?<![\w.])gfx\.sheet\s*\(/.test(source);

/**
 * Rewrites the sprite numbers written as literals into a Lua source, scanning so a half-typed file
 * still works.
 */
export function rewriteSpriteNumbers(source: string, remap: SpriteRemap): Rewrite {
  let out = '';
  let changed = 0;
  const unsureAt: number[] = [];
  const written: Rewrite['written'] = [];
  let i = 0;
  while (i < source.length) {
    const skipped = skipDead(source, i);
    if (skipped > i) {
      out += source.slice(i, skipped);
      i = skipped;
      continue;
    }
    const call = CALLS.find((candidate) => matchesCall(source, i, candidate.name));
    if (!call) {
      out += source.slice(i, i + 1);
      i += 1;
      continue;
    }
    const callAt = i;
    const open = source.indexOf('(', i + call.name.length);
    out += source.slice(i, open + 1);
    i = open + 1;
    const args = splitArgs(source, i);
    if (!args) {
      continue;
    }
    const wanted = args.parts[call.arg];
    if (wanted === undefined) {
      out += source.slice(i, args.end);
      i = args.end;
      continue;
    }
    const literal = /^\s*(\d+)\s*$/.exec(wanted);
    if (!literal) {
      if (!asksByName(wanted)) {
        unsureAt.push(callAt);
      }
      out += source.slice(i, args.end);
      i = args.end;
      continue;
    }
    const from = Number(literal[1]);
    const to = remap.get(from);
    written.push({ at: callAt, number: from });
    if (to !== undefined) {
      changed += 1;
      args.parts[call.arg] = wanted.replace(String(from), String(to));
    }
    out += args.parts.join(',');
    i = args.end;
  }

  return { text: out, changed, unsure: unsureAt.length, unsureAt, written };
}
