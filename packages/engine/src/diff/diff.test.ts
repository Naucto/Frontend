import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { blankGame } from '../game/blank-game';
import { EditableGame } from '../game/EditableGame';
import { FIRST_MAP_ID, FIRST_SHEET_ID } from '../game/keys';
import type { Instrument, Pattern } from '../sound/model';
import { type ChangeItem, computeChanges, connectedAreas } from './changes';
import { decide } from './decisions';
import { lineDiff, lineHunks, mergeLines, wordDiff } from './lines';
import { displayState, mergeAccepted, mergeWithDoubts } from './merge';

/** A copy of `game` as a second, unrelated document, the way a proposal or a version arrives. */
function fork(doc: Y.Doc): { doc: Y.Doc; game: EditableGame } {
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
  return { doc: copy, game: new EditableGame(copy) };
}

function base(): { doc: Y.Doc; game: EditableGame } {
  const doc = new Y.Doc();
  const game = blankGame(doc);
  game.addFile('main', 'local x = 1\nprint(x)\nreturn x', 'main');
  return { doc, game };
}

const keys = (items: ChangeItem[]): string[] => items.map((item) => item.key);
/** The key of the `index`-th change of `type`, as keys name changes by what they are. */
const keyOf = (items: ChangeItem[], type: ChangeItem['type'], index = 0): string =>
  items.filter((item) => item.type === type)[index]?.key ?? '';

describe('line diff', () => {
  it('pairs a replaced line and cuts hunks at kept lines', () => {
    const rows = lineDiff('a\nb\nc\nd', 'a\nB\nc\nd\ne');
    expect(rows.map((row) => row.kind)).toEqual(['same', 'changed', 'same', 'same', 'added']);
    expect(lineHunks(rows)).toEqual([
      { start: 1, end: 2 },
      { start: 4, end: 5 },
    ]);
  });

  it('merges only the hunks taken', () => {
    const rows = lineDiff('a\nb\nc', 'a\nB\nc\nd');
    const hunks = lineHunks(rows);
    expect(mergeLines(rows, hunks, new Set([1]))).toBe('a\nb\nc\nd');
    expect(mergeLines(rows, hunks, new Set([0]))).toBe('a\nB\nc');
    expect(mergeLines(rows, hunks, new Set())).toBe('a\nb\nc');
  });

  it('marks the words that changed in a line', () => {
    expect(wordDiff('x = 1', 'x = 2')).toEqual([
      { text: 'x = ', kind: 'same' },
      { text: '1', kind: 'removed' },
      { text: '2', kind: 'added' },
    ]);
  });
});

describe('changes between two snapshots', () => {
  it('finds code hunks, a new file and a removed one', () => {
    const current = base();
    current.game.addFile('old', 'gone', 'old');
    const proposed = fork(current.doc);
    const main = proposed.game.files.find((file) => file.id === 'main');
    proposed.game.transact(() => {
      main?.text.delete(0, main.text.length);
      main?.text.insert(0, 'local x = 2\nprint(x)\nreturn x\n-- end');
    });
    proposed.game.removeFile('old');
    proposed.game.addFile('player', 'p = {}', 'player');
    const items = computeChanges(current.game, proposed.game);
    expect(keys(items)).toEqual([
      expect.stringMatching(/^code:main#h:/),
      expect.stringMatching(/^code:main#h:/),
      'code:player',
      'code:old',
    ]);
    expect(new Set(keys(items)).size).toBe(4);
    expect(items.map((item) => item.kind)).toEqual(['EDIT', 'NEW', 'NEW', 'DELETED']);
  });

  it('keeps a hunk’s key when someone edits elsewhere, and keys their edit apart', () => {
    const lines = (edit: (at: string[]) => void): string => {
      const at = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
      edit(at);
      return at.join('\n');
    };
    const saved = base();
    saved.game.setFileText(
      'main',
      lines(() => undefined),
    );
    const current = fork(saved.doc);
    current.game.setFileText(
      'main',
      lines((at) => {
        at[1] = 'TWO';
        at[8] = 'NINE';
      }),
    );
    const before = computeChanges(current.game, saved.game);
    const [two, nine] = before.map((item) => item.key);
    // A collaborator edits line 5 while the review is open.
    current.game.setFileText(
      'main',
      lines((at) => {
        at[1] = 'TWO';
        at[4] = 'FIVE!';
        at[8] = 'NINE';
      }),
    );
    const after = computeChanges(current.game, saved.game);
    expect(after).toHaveLength(3);
    expect([after[0]?.key, after[2]?.key]).toEqual([two, nine]);
    expect(after[1]?.key).not.toBe(nine);

    // Keep line 9, refuse line 2: with the list read before the edit, the edit stays theirs.
    const state = mergeAccepted(current.doc, saved.game, before, new Set([nine ?? '']));
    const merged = new EditableGame(new Y.Doc());
    merged.restoreFrom(state);
    expect(merged.files.find((file) => file.id === 'main')?.text.toString()).toBe(
      lines((at) => {
        at[1] = 'TWO';
        at[4] = 'FIVE!';
      }),
    );
  });

  it('ties a map painted with a new sheet’s sprites to that sheet', () => {
    const current = base();
    const proposed = fork(current.doc);
    proposed.game.addSheet('foes', 64, 64, 'foes');
    const foes = proposed.game.sheets.find((sheet) => sheet.id === 'foes');
    proposed.game.maps[0]?.setTile(3, 3, foes?.base ?? 0);
    proposed.game.addMap('den', 8, 8, 'den');
    proposed.game.maps.find((map) => map.id === 'den')?.setTile(1, 1, (foes?.base ?? 0) + 1);
    const items = computeChanges(current.game, proposed.game);
    const area = keyOf(items, 'map-area');
    const refused = decide(items, new Map(), ['art:foes'], 'no');
    expect([refused.get(area), refused.get('map:den')]).toEqual(['no', 'no']);
    expect(decide(items, new Map(), [area], 'ok').get('art:foes')).toBe('ok');
  });

  it('groups changed tiles into areas, eight neighbours apart', () => {
    const changed = new Uint8Array(5 * 3);
    // Two cells on a diagonal and one far away.
    changed[0] = 1;
    changed[6] = 1;
    changed[4] = 1;
    expect(connectedAreas(changed, 5, 3)).toEqual([[0, 6], [4]]);
  });

  it('ties the cells of a grown map to its size', () => {
    const current = base();
    const proposed = fork(current.doc);
    const map = proposed.game.maps.find((held) => held.id === FIRST_MAP_ID);
    const { width, height } = map ?? { width: 0, height: 0 };
    proposed.game.resizeMap(FIRST_MAP_ID, width + 4, height);
    const grown = proposed.game.maps.find((held) => held.id === FIRST_MAP_ID);
    grown?.setTile(width + 1, 0, 3);
    grown?.setTile(0, 0, 5);
    const items = computeChanges(current.game, proposed.game);
    const size = items.find((item) => item.type === 'map-size');
    const inside = items.find((item) => item.type === 'map-area' && item.bounds.x === 0)!;
    const outside = items.find((item) => item.type === 'map-area' && item.bounds.x > 0)!;
    expect(size?.deps?.onReject).toEqual([outside.key]);
    expect(outside.deps?.onAccept).toEqual([size?.key]);
    expect(inside.deps).toBeUndefined();
  });

  it('finds an edited sprite, its flag and a palette colour', () => {
    const current = base();
    const proposed = fork(current.doc);
    const sheet = proposed.game.sheets.find((held) => held.id === FIRST_SHEET_ID);
    sheet?.setPixel(9, 1, 4);
    sheet?.setFlag(sheet.base + 1, 0b101);
    proposed.game.setPaletteColour(2, '#123456');
    const items = computeChanges(current.game, proposed.game);
    expect(keys(items)).toEqual([
      `art:${FIRST_SHEET_ID}#c1,0`,
      `art:${FIRST_SHEET_ID}#c1,0#f`,
      'palette#2',
    ]);
    expect(items[0]?.kind).toBe('NEW');
  });
});

describe('decisions', () => {
  it('pulls a new instrument in with the pattern that plays it, and out with it', () => {
    const current = base();
    const proposed = fork(current.doc);
    const bell: Instrument = {
      ...([...current.game.getInstruments().values()][0] ?? ({} as Instrument)),
      id: 'bell',
      name: 'bell',
    };
    proposed.game.setInstrument(bell);
    const pattern: Pattern = {
      id: 'p14',
      slot: 14,
      name: 'chorus',
      bpm: 120,
      stepsPerBeat: 4,
      steps: 16,
      notes: [{ step: 0, pitch: 60, length: 1, instrument: 'bell', volume: 1 }],
    };
    proposed.game.setPattern(pattern);
    const items = computeChanges(current.game, proposed.game);
    const accepted = decide(items, new Map(), ['sound:patterns:p14'], 'ok');
    expect(accepted.get('sound:instruments:bell')).toBe('ok');
    const rejected = decide(items, accepted, ['sound:instruments:bell'], 'no');
    expect(rejected.get('sound:patterns:p14')).toBe('no');
    expect(
      decide(items, rejected, ['sound:patterns:p14'], 'pending').has('sound:patterns:p14'),
    ).toBe(false);
  });
});

describe('merge', () => {
  it('takes the accepted changes and leaves the rest as they were', () => {
    const current = base();
    const proposed = fork(current.doc);
    const main = proposed.game.files.find((file) => file.id === 'main');
    proposed.game.transact(() => {
      main?.text.delete(0, main.text.length);
      main?.text.insert(0, 'local x = 2\nprint(x)\nreturn x\n-- end');
    });
    proposed.game.addFile('player', 'p = {}', 'player');
    proposed.game.maps.find((held) => held.id === FIRST_MAP_ID)?.setTile(2, 2, 7);
    const items = computeChanges(current.game, proposed.game);
    const state = mergeAccepted(
      current.doc,
      proposed.game,
      items,
      new Set([keyOf(items, 'code-hunk', 1), 'code:player', keyOf(items, 'map-area')]),
    );
    const merged = new EditableGame(new Y.Doc());
    merged.restoreFrom(state);
    expect(merged.files.find((file) => file.id === 'main')?.text.toString()).toBe(
      'local x = 1\nprint(x)\nreturn x\n-- end',
    );
    expect(merged.files.find((file) => file.id === 'player')?.text.toString()).toBe('p = {}');
    expect(merged.maps.find((held) => held.id === FIRST_MAP_ID)?.getTile(2, 2)).toBe(7);
    // The current document is read, never written.
    expect(current.game.files.find((file) => file.id === 'player')).toBeUndefined();
  });
});

describe('sprite numbers', () => {
  const opened = (state: Uint8Array): EditableGame => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, state);
    return new EditableGame(doc);
  };
  const tile = (game: EditableGame): number | undefined => game.maps[0]?.getTile(0, 0);
  const text = (game: EditableGame): string | undefined =>
    game.files.find((file) => file.id === 'main')?.text.toString();

  it('carries what is kept onto the numbers of the sheets that are kept', () => {
    const current = base();
    const proposed = fork(current.doc);
    proposed.game.addSheet('one', 64, 64, 's1');
    proposed.game.addSheet('two', 64, 64, 's2');
    proposed.game.maps[0]?.setTile(0, 0, 320);
    proposed.game.setFileText(
      'main',
      'gfx.draw_sprite(320, 0, 0)\ngfx.draw_sprite(256, 0, 0)\ngfx.draw_sprite(320 + p, 0, 0)\ngfx.draw_sprite(gfx.sheet("two") + p, 0, 0)',
    );
    const items = computeChanges(current.game, proposed.game);
    const merged = mergeWithDoubts(
      current.doc,
      proposed.game,
      items,
      new Set(keys(items).filter((key) => key !== 'art:s1')),
    );
    const game = opened(merged.state);
    expect(game.sheets.map((sheet) => [sheet.id, sheet.base])).toEqual([
      [FIRST_SHEET_ID, 0],
      ['s2', 256],
    ]);
    expect(tile(game)).toBe(256);
    expect(text(game)?.split('\n').slice(0, 1)).toEqual(['gfx.draw_sprite(256, 0, 0)']);
    expect(merged.doubts).toEqual([
      { file: 'main', line: 2, why: 'gone' },
      { file: 'main', line: 3, why: 'computed' },
    ]);
  });

  it('keeps a whole file and a whole map of the proposal on its sheets', () => {
    const current = base();
    const proposed = fork(current.doc);
    proposed.game.addSheet('theirs', 64, 64, 's1');
    proposed.game.addMap('cave', 8, 8, 'cave');
    proposed.game.maps.find((map) => map.id === 'cave')?.setTile(1, 1, 257);
    proposed.game.addFile('foe', 'gfx.draw_sprite(257, 0, 0)', 'foe');
    current.game.addSheet('mine', 64, 64, 'u1');
    current.game.maps[0]?.setTile(0, 0, 256);
    const items = computeChanges(current.game, proposed.game);
    const taken = keys(items).filter((key) => ['art:s1', 'map:cave', 'code:foe'].includes(key));
    const game = opened(mergeAccepted(current.doc, proposed.game, items, new Set(taken)));
    expect(tile(game)).toBe(256);
    expect(game.maps.find((map) => map.id === 'cave')?.getTile(1, 1)).toBe(321);
    expect(game.files.find((file) => file.id === 'foe')?.text.toString()).toBe(
      'gfx.draw_sprite(321, 0, 0)',
    );
  });

  it('lists no change for a number that only follows its sheet, resized or not', () => {
    const current = base();
    current.game.addSheet('second', 64, 64, 's2');
    current.game.maps[0]?.setTile(0, 0, 256);
    current.game.setFileText('main', 'gfx.draw_sprite(256, 0, 0)\nreturn 1');
    const proposed = fork(current.doc);
    proposed.game.resizeSheet(FIRST_SHEET_ID, 128, 192);
    const moved = tile(proposed.game);
    expect(moved).not.toBe(256);
    // Where the second sheet was is now a cell of the first.
    proposed.game.maps[0]?.setTile(1, 0, 256);
    proposed.game.setFileText('main', `gfx.draw_sprite(${String(moved)}, 0, 0)\nreturn 2`);
    const items = computeChanges(current.game, proposed.game);
    expect(items.map((item) => item.type)).toEqual(['code-hunk', 'sheet-size', 'map-area']);
    expect(keyOf(items, 'sheet-size')).toBe(`art:${FIRST_SHEET_ID}#size`);
    const all = opened(mergeAccepted(current.doc, proposed.game, items, new Set(keys(items))));
    expect([tile(all), text(all)]).toEqual([tile(proposed.game), text(proposed.game)]);
    const codeOnly = opened(
      mergeAccepted(current.doc, proposed.game, items, new Set([keyOf(items, 'code-hunk')])),
    );
    expect([tile(codeOnly), text(codeOnly)]).toEqual([256, 'gfx.draw_sprite(256, 0, 0)\nreturn 2']);
  });
});

describe('display', () => {
  it('draws what is waiting as kept, except a removal, and leaves out what was refused', () => {
    const current = base();
    current.game.maps.find((held) => held.id === FIRST_MAP_ID)?.setTile(9, 9, 4);
    const proposed = fork(current.doc);
    const map = proposed.game.maps.find((held) => held.id === FIRST_MAP_ID);
    map?.setTile(2, 2, 7);
    map?.setTile(9, 9, 0);
    proposed.game.addFile('player', 'p = {}', 'player');
    const items = computeChanges(current.game, proposed.game);
    const shown = new EditableGame(new Y.Doc());
    shown.restoreFrom(
      displayState(current.doc, proposed.game, items, new Map([['code:player', 'no' as const]])),
    );
    const tiles = shown.maps.find((held) => held.id === FIRST_MAP_ID);
    expect(tiles?.getTile(2, 2)).toBe(7);
    expect(tiles?.getTile(9, 9)).toBe(4);
    expect(shown.files.find((file) => file.id === 'player')).toBeUndefined();
  });
});

describe('controls, names and rules', () => {
  it('reviews a control whole, whatever of it changed', () => {
    const current = base();
    for (const action of current.game.actions) {
      current.game.removeAction(action.id);
    }
    const id = current.game.addAction({ name: 'jump' }) ?? '';
    const old = current.game.addAction({ name: 'old' }) ?? '';
    const proposed = fork(current.doc);
    proposed.game.plugInput(id, { kind: 'key', player: 0, key: 'k' });
    proposed.game.removeAction(old);
    // Taking the name of the one that goes.
    proposed.game.addAction({ name: 'old', label: 'Newer' });
    const items = computeChanges(current.game, proposed.game);
    expect(items.map((item) => [item.editor, item.kind]).sort()).toEqual([
      ['game', 'DELETED'],
      ['game', 'EDIT'],
      ['game', 'NEW'],
    ]);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, mergeAccepted(current.doc, proposed.game, items, new Set(keys(items))));
    const merged = new EditableGame(doc).actions;
    expect(merged.map((action) => [action.name, action.label, action.inputs.length])).toEqual([
      ['jump', 'jump', 1],
      ['old', 'Newer', 0],
    ]);
  });

  it('takes a new name of a sheet and of a map', () => {
    const current = base();
    const proposed = fork(current.doc);
    proposed.game.describeSheet(FIRST_SHEET_ID, 'heroes', null);
    proposed.game.describeMap(FIRST_MAP_ID, 'cave', null);
    const items = computeChanges(current.game, proposed.game);
    expect(items.map((item) => item.type).sort()).toEqual(['map-name', 'sheet-name']);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, mergeAccepted(current.doc, proposed.game, items, new Set(keys(items))));
    const merged = new EditableGame(doc);
    expect([merged.sheets[0]?.name, merged.maps[0]?.name]).toEqual(['heroes', 'cave']);
  });

  it('removes a net path alone, keeping one under it whose removal was refused', () => {
    const current = base();
    current.game.setNetPermission('players', 1);
    current.game.setNetPermission('players.score', 3);
    const proposed = fork(current.doc);
    proposed.game.removeNetPermissions('players');
    const items = computeChanges(current.game, proposed.game);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, mergeAccepted(current.doc, proposed.game, items, new Set(['net:players'])));
    const merged = new EditableGame(doc);
    expect(merged.netPermissions.has('players')).toBe(false);
    expect(merged.netPermissions.get('players.score')).toEqual({ flags: 3 });
  });
});
