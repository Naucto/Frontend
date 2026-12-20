import { readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { EditableGame } from './EditableGame';
import { exampleGame } from './example-game';
import { MAIN_FILE } from './keys';
import type { TutorialAssets } from './tutorial-assets';

// Every game the docs hand out: a tutorial's and an example a page runs in a mini editor.
const CONTENT = resolve(import.meta.dirname, '../../../../docs/content');
const ASSET_FILES = readdirSync(CONTENT, { recursive: true, encoding: 'utf8' })
  .filter((file) => basename(file) === 'assets.json')
  .map((file) => join(CONTENT, file));

describe('exampleGame', () => {
  it('is the starter game with the example’s code in its main file', () => {
    const starter = new EditableGame(new Y.Doc());
    starter.seedDefaults();
    const game = exampleGame({ lua: 'function _draw() end' });
    expect(game.files.map((file) => [file.id, file.name])).toEqual(
      starter.files.map((file) => [file.id, file.name]),
    );
    expect(game.entryFile?.name).toBe(MAIN_FILE);
    expect(game.entryFile?.text.toString()).toBe('function _draw() end');
    expect(game.palette).toEqual(starter.palette);
    expect(game.getSfx().size).toBe(0);
  });

  it('writes the assets over the starter game', () => {
    const game = exampleGame({
      lua: '',
      assets: {
        map: [{ row: 0, from: 0, to: 1, tile: 7 }],
        sound: { sfx: { '2': { name: 'beep', notes: [] } } },
      },
    });
    expect([0, 1, 2].map((x) => game.maps[0]?.getTile(x, 0))).toEqual([7, 7, 0]);
    expect(game.getSfx().get('2')?.name).toBe('beep');
  });

  it('builds each game on a document of its own that it may write', () => {
    const first = exampleGame({ lua: 'a = 1' });
    const second = exampleGame({ lua: 'b = 2' });
    expect(first.doc).not.toBe(second.doc);
    expect(first.entryFile?.text.toString()).toBe('a = 1');
    first.setSfx(0, { name: 'later', bpm: 120, stepsPerBeat: 4, steps: 16, notes: [] });
    expect(first.getSfx().get('0')?.name).toBe('later');
  });

  // A preset or a note the engine cannot name fails here rather than in a reader's new game.
  it.each(ASSET_FILES)('builds the game of %s', (file) => {
    const assets = JSON.parse(readFileSync(file, 'utf8')) as TutorialAssets;
    expect(() => exampleGame({ lua: '', assets })).not.toThrow();
  });
});
