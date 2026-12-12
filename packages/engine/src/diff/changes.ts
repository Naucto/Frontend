import type { EditableGame } from '../game/EditableGame';
import type { NetRule, SoundLibraryPart } from '../game/Game';
import { SPRITE_SIZE } from '../game/keys';
import { renumbering } from '../game/renumber';
import { type GameAction, inputId } from '../input/actions';
import type { Note, SongBlock } from '../sound/model';
import { type DiffRow, lineDiff, type LineHunk, lineHunks } from './lines';
import { soundChanges } from './sound-changes';

/** The editor a change is reviewed in. */
export type DiffEditor = 'game' | 'code' | 'art' | 'map' | 'sound' | 'net';

/** What a change does to the thing it targets. */
export type DiffKind = 'NEW' | 'EDIT' | 'DELETED';

/** The rail's order, which is also the order prev / next walks the changes in. */
export const DIFF_EDITORS: readonly DiffEditor[] = ['game', 'code', 'art', 'map', 'sound', 'net'];

/** A rectangle on a grid of cells, inclusive of `x` and `y` and exclusive of `x + w`, `y + h`. */
export interface CellBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  width: number;
  height: number;
}

/** The sound library parts that are reviewed one entry at a time. */
export type SoundPart = SoundLibraryPart;

interface ChangeBase {
  /**
   * Names the change by what it is, never by where it falls among the others, so a decision stays
   * on its change while someone edits elsewhere: e.g. `code:main#h:1x9k2q`. A change whose content
   * moves gets a new key, and is to be decided again.
   */
  key: string;
  editor: DiffEditor;
  kind: DiffKind;
  /** The file, sheet, map, sound entry or net path the change belongs to, for "whole file". */
  container: string;
  /** The changes counted and stepped through as one, where each can still be decided by itself. */
  group?: string;
  /**
   * What deciding this change decides with it. Read from references in the snapshots (a pattern
   * naming an instrument, a cell inside a grown sheet), never from whoever wrote the change.
   */
  deps?: { onAccept: string[]; onReject: string[] };
}

export interface CodeFileChange extends ChangeBase {
  type: 'code-file';
  fileId: string;
  name: string;
  /** The whole text on each side; the absent side is the empty string. */
  before: string;
  after: string;
}

export interface CodeNameChange extends ChangeBase {
  type: 'code-name';
  fileId: string;
  before: string;
  after: string;
}

export interface CodeHunkChange extends ChangeBase {
  type: 'code-hunk';
  fileId: string;
  /** Index of the hunk among the file's hunks, which is what the merge takes. */
  index: number;
  hunk: LineHunk;
}

export interface GridEntryChange extends ChangeBase {
  type: 'sheet' | 'map';
  id: string;
  name: string;
}

export interface GridNameChange extends ChangeBase {
  type: 'sheet-name' | 'map-name';
  id: string;
  before: string;
  after: string;
}

/** One of the game's controls, whole: its name, what it says of itself and what is plugged in. */
export interface ActionChange extends ChangeBase {
  type: 'action';
  id: string;
  before: GameAction | null;
  after: GameAction | null;
}

export interface GridSizeChange extends ChangeBase {
  type: 'sheet-size' | 'map-size';
  id: string;
  before: Size;
  after: Size;
}

export interface SheetCellChange extends ChangeBase {
  type: 'sheet-cell';
  sheetId: string;
  /** The cell's column and row on the sheet, in sprites. */
  col: number;
  row: number;
  /** The sprite number the cell has on the side that has it, the new side first. */
  sprite: number;
  before: Uint8Array;
  after: Uint8Array;
}

export interface SheetFlagsChange extends ChangeBase {
  type: 'sheet-flags';
  sheetId: string;
  col: number;
  row: number;
  sprite: number;
  before: number;
  after: number;
}

export interface PaletteChange extends ChangeBase {
  type: 'palette';
  index: number;
  before: string;
  after: string;
}

export interface MapAreaChange extends ChangeBase {
  type: 'map-area';
  mapId: string;
  bounds: CellBounds;
  /** Every changed tile of the area: x, y, before, after, flat. */
  cells: Int32Array;
}

export interface NetChange extends ChangeBase {
  type: 'net';
  path: string;
  before: NetRule | null;
  after: NetRule | null;
}

interface SoundChangeBase extends ChangeBase {
  part: SoundPart;
  id: string;
  name: string;
}

/** A whole entry of the sound library: one added, one removed, or a sample replaced. */
export interface SoundChange extends SoundChangeBase {
  type: 'sound';
  /** The stored entry on each side, decoded, or null where it is absent. */
  before: unknown;
  after: unknown;
}

/** One setting of an entry both sides have, by its path in it, e.g. `env.attack`. */
export interface SoundFieldChange extends SoundChangeBase {
  type: 'sound-field';
  field: string;
  before: unknown;
  after: unknown;
}

/** A note of a pattern or a sound effect. The notes of one instrument are a group. */
export interface SoundNoteChange extends SoundChangeBase {
  type: 'sound-note';
  before: Note | null;
  after: Note | null;
}

/** A block of a music's timeline. */
export interface SoundBlockChange extends SoundChangeBase {
  type: 'sound-block';
  before: SongBlock | null;
  after: SongBlock | null;
}

export type ChangeItem =
  | CodeFileChange
  | CodeNameChange
  | CodeHunkChange
  | GridEntryChange
  | GridNameChange
  | GridSizeChange
  | SheetCellChange
  | SheetFlagsChange
  | PaletteChange
  | MapAreaChange
  | NetChange
  | SoundChange
  | SoundFieldChange
  | SoundNoteChange
  | SoundBlockChange
  | ActionChange;

const kindOf = (had: boolean, has: boolean): DiffKind => {
  if (!had) {
    return 'NEW';
  }
  return has ? 'EDIT' : 'DELETED';
};

// ---- code -------------------------------------------------------------------

/** A file's rows and hunks, worked out once and shared by the change list and the merge. */
export interface FileDiff {
  fileId: string;
  rows: DiffRow[];
  hunks: LineHunk[];
}

/**
 * A sprite number that only follows its sheet is no change: it moves by itself where the sheet
 * does. One that stayed while its sheet moved is.
 */
export function fileDiffs(before: EditableGame, after: EditableGame): Map<string, FileDiff> {
  const renumbered = renumbering(before.sheets, after.sheets);
  const out = new Map<string, FileDiff>();
  const old = new Map(before.files.map((file) => [file.id, file.text.toString()]));
  for (const file of after.files) {
    const was = old.get(file.id);
    const now = file.text.toString();
    if (was === undefined || (was === now && !renumbered.moves.size)) {
      continue;
    }
    const rows = lineDiff(renumbered.text(was), now);
    if (rows.every((row) => row.kind === 'same')) {
      continue;
    }
    // Compared by the sprites they name, and shown as they are written.
    const lines = was.split('\n');
    for (const { left } of rows) {
      if (left) {
        left.text = lines[left.number - 1] ?? left.text;
      }
    }
    out.set(file.id, { fileId: file.id, rows, hunks: lineHunks(rows) });
  }
  return out;
}

export function codeChanges(
  before: EditableGame,
  after: EditableGame,
  diffs: Map<string, FileDiff>,
): ChangeItem[] {
  const out: ChangeItem[] = [];
  const old = new Map(before.files.map((file) => [file.id, file]));
  const now = new Map(after.files.map((file) => [file.id, file]));
  const ids = [...new Set([...now.keys(), ...old.keys()])];
  for (const fileId of ids) {
    const was = old.get(fileId);
    const is = now.get(fileId);
    const container = `code:${fileId}`;
    if (!was || !is) {
      out.push({
        key: container,
        editor: 'code',
        kind: kindOf(!!was, !!is),
        container,
        type: 'code-file',
        fileId,
        name: (is ?? was)?.name ?? fileId,
        before: was?.text.toString() ?? '',
        after: is?.text.toString() ?? '',
      });
      continue;
    }
    if (was.name !== is.name) {
      out.push({
        key: `${container}#name`,
        editor: 'code',
        kind: 'EDIT',
        container,
        type: 'code-name',
        fileId,
        before: was.name,
        after: is.name,
      });
    }
    const diff = diffs.get(fileId);
    const keys = diff ? hunkKeys(container, diff) : [];
    diff?.hunks.forEach((hunk, index) => {
      const rows = diff.rows.slice(hunk.start, hunk.end);
      const kind: DiffKind = rows.every((row) => row.kind === 'added')
        ? 'NEW'
        : rows.every((row) => row.kind === 'removed')
          ? 'DELETED'
          : 'EDIT';
      out.push({
        key: keys[index] ?? `${container}#h${String(index)}`,
        editor: 'code',
        kind,
        container,
        type: 'code-hunk',
        fileId,
        index,
        hunk,
      });
    });
  }
  return out;
}

/** A short name for a text, the same wherever it is computed: FNV-1a on 32 bits, in base 36. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * A hunk named by its lines and the line it follows, so that the same change keeps its key when
 * another hunk appears or goes above it. Two hunks that read the same take their order after it.
 */
function hunkKeys(container: string, diff: FileDiff): string[] {
  const seen = new Map<string, number>();
  return diff.hunks.map((hunk) => {
    const side = (text: string | undefined): string => text ?? '\u0001';
    const rows = diff.rows
      .slice(Math.max(0, hunk.start - 1), hunk.end)
      .map((row) => `${side(row.left?.text)}\u0000${side(row.right?.text)}`)
      .join('\n');
    const key = `${container}#h:${fingerprint(rows)}`;
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return count ? `${key}~${String(count)}` : key;
  });
}

// ---- grids ------------------------------------------------------------------

/**
 * The connected parts of a set of changed cells, eight neighbours apart at most, so a stroke drawn
 * on a diagonal is one area and two separate edits are two.
 */
export function connectedAreas(changed: Uint8Array, width: number, height: number): number[][] {
  const seen = new Uint8Array(changed.length);
  const areas: number[][] = [];
  for (let start = 0; start < changed.length; start += 1) {
    if (!changed[start] || seen[start]) {
      continue;
    }
    const area: number[] = [];
    const stack = [start];
    seen[start] = 1;
    while (stack.length) {
      const at = stack.pop() ?? 0;
      area.push(at);
      const x = at % width;
      const y = Math.floor(at / width);
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) {
            continue;
          }
          const next = ny * width + nx;
          if (changed[next] && !seen[next]) {
            seen[next] = 1;
            stack.push(next);
          }
        }
      }
    }
    areas.push(area.sort((a, b) => a - b));
  }
  return areas;
}

/**
 * A grown grid ties the cells of its new part to its size: such a cell cannot be kept without the
 * room it stands in, and refusing the room refuses the cell.
 */
function tieToSize(
  cells: ChangeItem[],
  size: GridSizeChange,
  inNewPart: (c: ChangeItem) => boolean,
): void {
  const tied = cells.filter(inNewPart).map((cell) => cell.key);
  if (!tied.length) {
    return;
  }
  size.deps = { onAccept: [], onReject: tied };
  for (const cell of cells) {
    if (tied.includes(cell.key)) {
      cell.deps = { onAccept: [size.key], onReject: [] };
    }
  }
}

function mapChanges(before: EditableGame, after: EditableGame): ChangeItem[] {
  const out: ChangeItem[] = [];
  const old = new Map(before.maps.map((map) => [map.id, map]));
  const now = new Map(after.maps.map((map) => [map.id, map]));
  const renumbered = renumbering(before.sheets, after.sheets);
  const differs = (from: number, to: number): boolean =>
    renumbered.tile(from) !== to && !(from === to && renumbered.gone(from));
  for (const id of new Set([...now.keys(), ...old.keys()])) {
    const was = old.get(id);
    const is = now.get(id);
    const container = `map:${id}`;
    if (!was || !is) {
      out.push({
        key: container,
        editor: 'map',
        kind: kindOf(!!was, !!is),
        container,
        type: 'map',
        id,
        name: (is ?? was)?.name ?? id,
      });
      continue;
    }
    if (was.name !== is.name) {
      out.push({
        key: `${container}#name`,
        editor: 'map',
        kind: 'EDIT',
        container,
        type: 'map-name',
        id,
        before: was.name,
        after: is.name,
      });
    }
    let size: GridSizeChange | null = null;
    if (was.width !== is.width || was.height !== is.height) {
      size = {
        key: `${container}#size`,
        editor: 'map',
        kind: 'EDIT',
        container,
        type: 'map-size',
        id,
        before: { width: was.width, height: was.height },
        after: { width: is.width, height: is.height },
      };
      out.push(size);
    }
    // Cells beyond the new size are what a shrink takes away; the size change says so on its own.
    const { width, height } = is;
    const changed = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        changed[y * width + x] = differs(was.getTile(x, y), is.getTile(x, y)) ? 1 : 0;
      }
    }
    const areas: MapAreaChange[] = connectedAreas(changed, width, height).map((area) => {
      const cells = new Int32Array(area.length * 4);
      let minX = width;
      let minY = height;
      let maxX = 0;
      let maxY = 0;
      let added = true;
      let removed = true;
      area.forEach((at, i) => {
        const x = at % width;
        const y = Math.floor(at / width);
        const from = was.getTile(x, y);
        const to = is.getTile(x, y);
        cells.set([x, y, from, to], i * 4);
        minX = Math.min(minX, x);
        minY = Math.min(minY, y);
        maxX = Math.max(maxX, x);
        maxY = Math.max(maxY, y);
        added &&= from === 0;
        removed &&= to === 0;
      });
      return {
        // By its cells, where they are and what they become, which no other area shares.
        key: `${container}#a:${fingerprint(cells.join(','))}`,
        editor: 'map',
        kind: added ? 'NEW' : removed ? 'DELETED' : 'EDIT',
        container,
        type: 'map-area',
        mapId: id,
        bounds: { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
        cells,
      };
    });
    if (size) {
      const grown = size;
      tieToSize(areas, grown, (cell) => {
        const { bounds } = cell as MapAreaChange;
        return (
          bounds.x + bounds.w > grown.before.width || bounds.y + bounds.h > grown.before.height
        );
      });
    }
    out.push(...areas);
  }
  return out;
}

function sheetChanges(before: EditableGame, after: EditableGame): ChangeItem[] {
  const out: ChangeItem[] = [];
  const old = new Map(before.sheets.map((sheet) => [sheet.id, sheet]));
  const now = new Map(after.sheets.map((sheet) => [sheet.id, sheet]));
  for (const id of new Set([...now.keys(), ...old.keys()])) {
    const was = old.get(id);
    const is = now.get(id);
    const container = `art:${id}`;
    if (!was || !is) {
      out.push({
        key: container,
        editor: 'art',
        kind: kindOf(!!was, !!is),
        container,
        type: 'sheet',
        id,
        name: (is ?? was)?.name ?? id,
      });
      continue;
    }
    if (was.name !== is.name) {
      out.push({
        key: `${container}#name`,
        editor: 'art',
        kind: 'EDIT',
        container,
        type: 'sheet-name',
        id,
        before: was.name,
        after: is.name,
      });
    }
    let size: GridSizeChange | null = null;
    if (was.width !== is.width || was.height !== is.height) {
      size = {
        key: `${container}#size`,
        editor: 'art',
        kind: 'EDIT',
        container,
        type: 'sheet-size',
        id,
        before: { width: was.width, height: was.height },
        after: { width: is.width, height: is.height },
      };
      out.push(size);
    }
    const cells: ChangeItem[] = [];
    for (let row = 0; row < is.rows; row += 1) {
      for (let col = 0; col < is.cols; col += 1) {
        const from = new Uint8Array(SPRITE_SIZE * SPRITE_SIZE);
        const to = new Uint8Array(SPRITE_SIZE * SPRITE_SIZE);
        let differs = false;
        let wasEmpty = true;
        let isEmpty = true;
        for (let y = 0; y < SPRITE_SIZE; y += 1) {
          for (let x = 0; x < SPRITE_SIZE; x += 1) {
            const px = col * SPRITE_SIZE + x;
            const py = row * SPRITE_SIZE + y;
            const a = was.getPixel(px, py);
            const b = is.getPixel(px, py);
            from[y * SPRITE_SIZE + x] = a;
            to[y * SPRITE_SIZE + x] = b;
            differs ||= a !== b;
            wasEmpty &&= a === 0;
            isEmpty &&= b === 0;
          }
        }
        const sprite = is.base + row * is.cols + col;
        const cellKey = `${container}#c${String(col)},${String(row)}`;
        if (differs) {
          cells.push({
            key: cellKey,
            editor: 'art',
            kind: wasEmpty ? 'NEW' : isEmpty ? 'DELETED' : 'EDIT',
            container,
            type: 'sheet-cell',
            sheetId: id,
            col,
            row,
            sprite,
            before: from,
            after: to,
          });
        }
        const inOld = col < was.cols && row < was.rows;
        const oldFlag = inOld ? was.getFlag(was.base + row * was.cols + col) : 0;
        const newFlag = is.getFlag(sprite);
        if (oldFlag !== newFlag) {
          cells.push({
            key: `${cellKey}#f`,
            editor: 'art',
            kind: 'EDIT',
            container,
            type: 'sheet-flags',
            sheetId: id,
            col,
            row,
            sprite,
            before: oldFlag,
            after: newFlag,
          });
        }
      }
    }
    if (size) {
      const grown = size;
      tieToSize(cells, grown, (cell) => {
        const { col, row } = cell as SheetCellChange;
        return (
          (col + 1) * SPRITE_SIZE > grown.before.width ||
          (row + 1) * SPRITE_SIZE > grown.before.height
        );
      });
    }
    out.push(...cells);
  }
  const oldPalette = before.palette;
  after.palette.forEach((hex, index) => {
    const was = oldPalette[index] ?? '';
    if (was.toLowerCase() !== hex.toLowerCase()) {
      out.push({
        key: `palette#${String(index)}`,
        editor: 'art',
        kind: 'EDIT',
        container: 'palette',
        type: 'palette',
        index,
        before: was,
        after: hex,
      });
    }
  });
  return out;
}

// ---- net ----------------------------------------------------------------------

function netChanges(before: EditableGame, after: EditableGame): ChangeItem[] {
  const rules = (game: EditableGame): Map<string, NetRule> => {
    const out = new Map<string, NetRule>();
    game.netPermissions.forEach((rule, path) => {
      out.set(path, rule);
    });
    return out;
  };
  const old = rules(before);
  const now = rules(after);
  const out: ChangeItem[] = [];
  for (const path of [...new Set([...old.keys(), ...now.keys()])].sort()) {
    const was = old.get(path) ?? null;
    const is = now.get(path) ?? null;
    if (was?.flags === is?.flags && !!was === !!is) {
      continue;
    }
    out.push({
      key: `net:${path}`,
      editor: 'net',
      kind: kindOf(!!was, !!is),
      container: `net:${path.split('.')[0] ?? path}`,
      type: 'net',
      path,
      before: was,
      after: is,
    });
  }
  return out;
}

// ---- controls -----------------------------------------------------------------

const actionText = (action: GameAction | null): string =>
  action === null
    ? ''
    : JSON.stringify([
        action.name,
        action.label,
        action.description,
        action.order,
        action.inputs.map(inputId),
      ]);

function actionChanges(before: EditableGame, after: EditableGame): ChangeItem[] {
  const old = new Map(before.actions.map((action) => [action.id, action]));
  const now = new Map(after.actions.map((action) => [action.id, action]));
  return [...new Set([...now.keys(), ...old.keys()])].flatMap((id): ActionChange[] => {
    const was = old.get(id) ?? null;
    const is = now.get(id) ?? null;
    if (actionText(was) === actionText(is)) {
      return [];
    }
    return [
      {
        key: `game:action:${id}`,
        editor: 'game',
        kind: kindOf(!!was, !!is),
        container: `game:action:${id}`,
        type: 'action',
        id,
        before: was,
        after: is,
      },
    ];
  });
}

/** The tiles a map change paints with: an area's new tiles, or every tile of a new map. */
function tilesPainted(item: ChangeItem, after: EditableGame): number[] {
  if (item.type === 'map-area') {
    return Array.from(item.cells.filter((_, i) => i % 4 === 3));
  }
  const map =
    item.type === 'map' && item.kind === 'NEW' && after.maps.find((held) => held.id === item.id);
  if (!map) {
    return [];
  }
  const tiles: number[] = [];
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      tiles.push(map.getTile(x, y));
    }
  }
  return tiles;
}

/**
 * A tile names its sprite by number, and a sheet `after` added holds the numbers from its base on:
 * a map area or a map painted with them cannot be kept without the sheet, and refusing the sheet
 * refuses them, as a pattern goes with the new instrument it plays.
 */
function tieToAddedSheets(items: ChangeItem[], after: EditableGame): void {
  const ranges = items.flatMap((item) => {
    const sheet =
      item.type === 'sheet' && item.kind === 'NEW'
        ? after.sheets.find((held) => held.id === item.id)
        : undefined;
    return sheet ? [{ item, from: sheet.base, to: sheet.base + sheet.count }] : [];
  });
  if (!ranges.length) {
    return;
  }
  for (const item of items) {
    const needed = new Set<ChangeItem>();
    for (const tile of tilesPainted(item, after)) {
      const range = ranges.find(({ from, to }) => tile >= from && tile < to);
      if (range) {
        needed.add(range.item);
      }
    }
    for (const sheet of needed) {
      item.deps ??= { onAccept: [], onReject: [] };
      item.deps.onAccept.push(sheet.key);
      sheet.deps ??= { onAccept: [], onReject: [] };
      sheet.deps.onReject.push(item.key);
    }
  }
}

/** Everything that differs between two snapshots, in rail order. */
export function computeChanges(before: EditableGame, after: EditableGame): ChangeItem[] {
  const items = [
    ...actionChanges(before, after),
    ...codeChanges(before, after, fileDiffs(before, after)),
    ...sheetChanges(before, after),
    ...mapChanges(before, after),
    ...soundChanges(before, after),
    ...netChanges(before, after),
  ];
  tieToAddedSheets(items, after);
  return items;
}

/** What a change is counted as: itself, or the group it is one of. */
export const unitOf = (item: ChangeItem): string => item.group ?? item.key;
