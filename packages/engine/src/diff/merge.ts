import * as Y from 'yjs';

import { EditableGame } from '../game/EditableGame';
import { SPRITE_SIZE } from '../game/keys';
import { heldShapes, type Renumbering, renumbering, rewriteSpriteNumbers } from '../game/renumber';
import type { Instrument, Pattern, Sfx, Song } from '../sound/model';
import { type ChangeItem, codeChanges, fileDiffs, type SoundChange } from './changes';
import { mergedRows } from './lines';
import { applySoundEdits, isSoundEdit } from './sound-changes';

/** The first stage at which the sheets are the ones the merge gives. */
const FIRST_NUMBERED = 2;

/**
 * The order a merge takes changes in: a grid exists and has its size before its cells are set, and
 * every sheet is there before what names a sprite by its number.
 */
const STAGE: Record<ChangeItem['type'], number> = {
  sheet: 0,
  'sheet-size': 1,
  map: FIRST_NUMBERED,
  'map-size': 3,
  'sheet-cell': 2,
  'sheet-flags': 2,
  'map-area': 4,
  palette: 2,
  'code-file': FIRST_NUMBERED,
  'code-name': 3,
  'code-hunk': 3,
  net: 2,
  sound: 2,
  'sound-field': 3,
  'sound-note': 3,
  'sound-block': 3,
  'sheet-name': 1,
  'map-name': 3,
  // What goes leaves its name and its place to what comes.
  action: 2,
};

/** Takes removed controls out before any is put in, whose name one of them may have had. */
const inStages = (a: ChangeItem, b: ChangeItem): number =>
  STAGE[a.type] - STAGE[b.type] ||
  (a.type === 'action' && b.type === 'action'
    ? Number(a.kind !== 'DELETED') - Number(b.kind !== 'DELETED')
    : 0);

function writeSound(game: EditableGame, change: SoundChange): void {
  const { part, id, after } = change;
  if (after === null) {
    game.removeSound(part, id);
    return;
  }
  switch (part) {
    case 'patterns':
      game.setPattern(after as Pattern);
      break;
    case 'songs':
      game.setSong(Number(id), after as Song);
      break;
    case 'sfx':
      game.setSfx(Number(id), after as Sfx);
      break;
    case 'instruments':
      game.setInstrument(after as Instrument);
      break;
    case 'samples':
      game.transact(() => {
        game.samples.set(id, after as string);
      });
      break;
  }
}

/**
 * Puts one change into `game`, as `proposed` has it, the sprites it names read through `numbers`. A hunk of code is not put in here: the hunks
 * of a file are merged together, since one moves the lines of the next.
 */
function applyChange(
  game: EditableGame,
  proposed: EditableGame,
  item: ChangeItem,
  numbers: Renumbering | null,
): void {
  const tileOf = (sprite: number): number => numbers?.tile(sprite) ?? sprite;
  switch (item.type) {
    case 'code-file':
      if (item.kind === 'DELETED') {
        game.removeFile(item.fileId);
      } else {
        game.addFile(item.name, numbers?.text(item.after) ?? item.after, item.fileId);
      }
      break;
    case 'code-name':
      game.renameFile(item.fileId, item.after);
      break;
    case 'code-hunk':
      break;
    case 'sheet': {
      if (item.kind === 'DELETED') {
        game.removeSheet(item.id);
        break;
      }
      const source = proposed.sheets.find((sheet) => sheet.id === item.id);
      if (!source) {
        break;
      }
      game.addSheet(source.name, source.width, source.height, source.id);
      const made = game.sheets.find((sheet) => sheet.id === item.id);
      game.transact(() => {
        for (let y = 0; y < source.height; y += 1) {
          for (let x = 0; x < source.width; x += 1) {
            const colour = source.getPixel(x, y);
            if (colour) {
              made?.setPixel(x, y, colour);
            }
          }
        }
        for (let local = 0; local < source.count; local += 1) {
          const flag = source.getFlag(source.base + local);
          if (flag && made) {
            made.setFlag(made.base + local, flag);
          }
        }
      });
      break;
    }
    case 'map': {
      if (item.kind === 'DELETED') {
        game.removeMap(item.id);
        break;
      }
      const source = proposed.maps.find((map) => map.id === item.id);
      if (!source) {
        break;
      }
      game.addMap(source.name, source.width, source.height, source.id);
      const made = game.maps.find((map) => map.id === item.id);
      game.transact(() => {
        for (let y = 0; y < source.height; y += 1) {
          for (let x = 0; x < source.width; x += 1) {
            const tile = source.getTile(x, y);
            if (tile) {
              made?.setTile(x, y, tileOf(tile));
            }
          }
        }
      });
      break;
    }
    case 'sheet-name': {
      const sheet = game.sheets.find((held) => held.id === item.id);
      game.describeSheet(item.id, item.after, sheet?.colour ?? null);
      break;
    }
    case 'map-name': {
      const map = game.maps.find((held) => held.id === item.id);
      game.describeMap(item.id, item.after, map?.colour ?? null);
      break;
    }
    case 'action':
      if (item.after === null) {
        game.removeAction(item.id);
      } else {
        game.putAction(item.after);
      }
      break;
    case 'sheet-size':
      game.resizeSheet(item.id, item.after.width, item.after.height);
      break;
    case 'map-size':
      game.resizeMap(item.id, item.after.width, item.after.height);
      break;
    case 'sheet-cell': {
      const sheet = game.sheets.find((held) => held.id === item.sheetId);
      game.transact(() => {
        for (let y = 0; y < SPRITE_SIZE; y += 1) {
          for (let x = 0; x < SPRITE_SIZE; x += 1) {
            sheet?.setPixel(
              item.col * SPRITE_SIZE + x,
              item.row * SPRITE_SIZE + y,
              item.after[y * SPRITE_SIZE + x] ?? 0,
            );
          }
        }
      });
      break;
    }
    case 'sheet-flags': {
      const sheet = game.sheets.find((held) => held.id === item.sheetId);
      sheet?.setFlag(sheet.base + item.row * sheet.cols + item.col, item.after);
      break;
    }
    case 'map-area': {
      const map = game.maps.find((held) => held.id === item.mapId);
      game.transact(() => {
        for (let i = 0; i < item.cells.length; i += 4) {
          map?.setTile(item.cells[i] ?? 0, item.cells[i + 1] ?? 0, tileOf(item.cells[i + 3] ?? 0));
        }
      });
      break;
    }
    case 'palette':
      game.setPaletteColour(item.index, item.after);
      break;
    case 'net':
      if (item.after === null) {
        game.dropNetRule(item.path);
      } else if (item.after.flags !== undefined) {
        game.setNetPermission(item.path, item.after.flags);
      } else if (item.before === null) {
        game.declareNetPath(item.path);
      } else {
        game.inheritNetPermission(item.path);
      }
      break;
    case 'sound':
      writeSound(game, item);
      break;
    case 'sound-field':
    case 'sound-note':
    case 'sound-block':
      applySoundEdits(game, [item]);
      break;
  }
}

/** Puts changes in, in the order they need. Code hunks are left out, as by `applyChange`. */
export function applyChanges(
  game: EditableGame,
  proposed: EditableGame,
  items: readonly ChangeItem[],
): void {
  let numbers: Renumbering | null = null;
  for (const item of items.filter((each) => !isSoundEdit(each)).sort(inStages)) {
    if (STAGE[item.type] >= FIRST_NUMBERED) {
      numbers ??= renumbering(proposed.sheets, game.sheets);
    }
    applyChange(game, proposed, item, numbers);
  }
  applySoundEdits(game, items.filter(isSoundEdit));
}

/** A line of code whose sprite number the merge could not put right by itself. */
export interface SpriteDoubt {
  file: string;
  /** 1-based, in the merged text. */
  line: number;
  /** `computed`: worked out when the game runs. `gone`: it names a sprite that is not kept. */
  why: 'computed' | 'gone';
}

export interface MergeResult {
  /** A full Yjs state. */
  state: Uint8Array;
  doubts: SpriteDoubt[];
}

/** One side's text of a file: its lines as merged, and what is doubtful in each. */
interface SideText {
  lines: string[];
  doubts: Map<number, SpriteDoubt['why']>;
}

function sideText(source: string, numbers: Renumbering): SideText {
  const read = rewriteSpriteNumbers(source, numbers.moves);
  const lineOf = (at: number): number => source.slice(0, at).split('\n').length;
  const doubts: SideText['doubts'] = new Map();
  if (numbers.moves.size) {
    for (const at of read.unsureAt) {
      doubts.set(lineOf(at), 'computed');
    }
  }
  for (const { at, number } of read.written) {
    if (numbers.gone(number)) {
      doubts.set(lineOf(at), 'gone');
    }
  }
  return { lines: read.text.split('\n'), doubts };
}

/**
 * The document `current` becomes when the changes of `accepted` are taken from `proposed` and
 * everything else is left as `current` has it. `current` itself is not touched: the caller puts the
 * result back through `EditableGame.restoreFrom`, the gate every edit goes through.
 *
 * A sprite keeps the number its sheets give it, and those are neither side's once only some of the
 * sheets are taken: what each side names by number is carried onto the numbers of the result.
 */
export function mergeWithDoubts(
  current: Y.Doc,
  proposed: EditableGame,
  items: readonly ChangeItem[],
  accepted: ReadonlySet<string>,
): MergeResult {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, Y.encodeStateAsUpdate(current));
  const game = new EditableGame(doc);
  try {
    const taken = items.filter((item) => accepted.has(item.key));
    const newFiles = new Set(
      taken.flatMap((item) =>
        item.type === 'code-file' && item.kind === 'NEW' ? [item.fileId] : [],
      ),
    );
    // The hunks are found again in `current` as it is now, by key: one someone added meanwhile is
    // not among those decided, and a decided one keeps its decision wherever it moved.
    const diffs = fileDiffs(game, proposed);
    const hunksTaken = new Map<string, Set<number>>();
    for (const item of codeChanges(game, proposed, diffs)) {
      if (item.type === 'code-hunk' && accepted.has(item.key)) {
        const held = hunksTaken.get(item.fileId) ?? new Set<number>();
        held.add(item.index);
        hunksTaken.set(item.fileId, held);
      }
    }
    const sources = new Map(game.files.map((file) => [file.id, file.text.toString()]));
    const sheets = heldShapes(game.sheets);
    applyChanges(game, proposed, taken);

    const ours = renumbering(sheets, game.sheets);
    const theirs = renumbering(proposed.sheets, game.sheets);
    const doubts: SpriteDoubt[] = [];
    for (const file of game.files) {
      const proposedText = (): string =>
        proposed.files.find((held) => held.id === file.id)?.text.toString() ?? '';
      const source = newFiles.has(file.id) ? null : (sources.get(file.id) ?? '');
      const left = source === null ? sideText(proposedText(), theirs) : sideText(source, ours);
      const indexes = hunksTaken.get(file.id);
      const diff = indexes && diffs.get(file.id);
      if (!diff) {
        for (const [line, why] of left.doubts) {
          doubts.push({ file: file.name, line, why });
        }
        continue;
      }
      const right = sideText(proposedText(), theirs);
      const rows = mergedRows(diff.rows, diff.hunks, indexes);
      rows.forEach(({ side, number }, at) => {
        const why = (side === 'left' ? left : right).doubts.get(number);
        if (why) {
          doubts.push({ file: file.name, line: at + 1, why });
        }
      });
      game.setFileText(
        file.id,
        rows
          .map(({ side, number }) => (side === 'left' ? left : right).lines[number - 1] ?? '')
          .join('\n'),
      );
    }
    return { state: Y.encodeStateAsUpdate(doc), doubts };
  } finally {
    game.destroy();
    doc.destroy();
  }
}

/** The state `mergeWithDoubts` gives. */
export const mergeAccepted = (
  current: Y.Doc,
  proposed: EditableGame,
  items: readonly ChangeItem[],
  accepted: ReadonlySet<string>,
): Uint8Array => mergeWithDoubts(current, proposed, items, accepted).state;

/** A thing added or removed whole, which keeps its place in a list whatever was decided. */
const isListed = (item: ChangeItem): boolean =>
  item.kind !== 'EDIT' &&
  (item.type === 'sound' || item.type === 'sheet' || item.type === 'map' || item.type === 'action');

/**
 * What the editors draw while diff mode is on: every change not refused, as it would be once
 * kept, so a change is seen where it lands. A removal still waiting is not taken: what it would
 * remove stays drawn, for the hatch over it to say it goes. A sheet, a map, a sound or a control
 * stays listed even once refused or gone, so that its decision can be taken back where it is.
 */
export function displayState(
  current: Y.Doc,
  proposed: EditableGame,
  items: readonly ChangeItem[],
  decisions: ReadonlyMap<string, 'pending' | 'ok' | 'no'>,
): Uint8Array {
  const shown = items.filter((item) => {
    if (isListed(item)) {
      return item.kind === 'NEW';
    }
    const decision = decisions.get(item.key) ?? 'pending';
    return decision === 'ok' || (decision === 'pending' && item.kind !== 'DELETED');
  });
  return mergeAccepted(current, proposed, items, new Set(shown.map((item) => item.key)));
}
