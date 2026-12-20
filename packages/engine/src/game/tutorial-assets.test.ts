import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { INSTRUMENT_PRESETS } from '../sound/presets';
import { EditableGame } from './EditableGame';
import { SPRITE_SIZE } from './keys';
import { applyTutorialAssets } from './tutorial-assets';

describe('applyTutorialAssets', () => {
  it('draws each sprite at its number, sets its flags and paints the map spans', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    applyTutorialAssets(game, {
      sprites: { '33': ['4.......', '.5......', ...Array<string>(6).fill('........')] },
      flags: { '33': 2 },
      map: [{ row: 3, from: 2, to: 4, tile: 33 }],
    });
    // Sprite 33 is the second cell of the third row of the sheet.
    const ox = (33 % 16) * SPRITE_SIZE;
    const oy = 2 * SPRITE_SIZE;
    expect(game.sheets[0]?.getPixel(ox, oy)).toBe(4);
    expect(game.sheets[0]?.getPixel(ox + 1, oy + 1)).toBe(5);
    expect(game.sheets[0]?.getPixel(ox + 2, oy)).toBe(0);
    expect(game.flagBitOf(33, 1)).toBe(true);
    expect(game.flagBitOf(33, 0)).toBe(false);
    expect([2, 3, 4].map((x) => game.maps[0]?.getTile(x, 3))).toEqual([33, 33, 33]);
    expect(game.maps[0]?.getTile(5, 3)).toBe(0);
  });

  it('fills the sound library, from presets and note names, with the defaults for what is left out', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    applyTutorialAssets(game, {
      sound: {
        instruments: [
          { id: 'Laser', preset: 'Laser', colour: 11 },
          { id: 'plain', env: { attack: 0.5 } },
        ],
        patterns: [
          {
            id: 'p0',
            slot: 1,
            bpm: 100,
            notes: [{ step: 0, pitch: 'C4', length: 2, instrument: 'Laser' }],
          },
        ],
        sfx: {
          '3': {
            name: 'zap',
            notes: [{ step: 1, pitch: 91, length: 1, instrument: 'plain', volume: 0.5 }],
          },
        },
        songs: { '0': { bpm: 90, blocks: [{ id: 'b0', pattern: 'p0', start: 2 }] } },
      },
    });

    const laser = game.getInstruments().get('Laser');
    const preset = INSTRUMENT_PRESETS.find((entry) => entry.name === 'Laser');
    expect(laser).toMatchObject({ ...preset?.settings, id: 'Laser', name: 'Laser', colour: 11 });
    expect(laser).not.toHaveProperty('preset');
    expect(game.getInstruments().get('plain')?.env).toEqual({
      attack: 0.5,
      decay: 0.1,
      sustain: 0.6,
      release: 0.15,
    });
    expect(game.getPatterns().get('p0')).toMatchObject({
      slot: 1,
      bpm: 100,
      steps: 16,
      notes: [{ step: 0, pitch: 60, length: 2, instrument: 'Laser', volume: 1 }],
    });
    expect(game.getSfx().get('3')).toMatchObject({
      name: 'zap',
      notes: [{ step: 1, pitch: 91, length: 1, instrument: 'plain', volume: 0.5 }],
    });
    expect(game.getSongs().get('0')).toMatchObject({
      bpm: 90,
      blocks: [{ id: 'b0', pattern: 'p0', start: 2, repeat: 1, track: 0 }],
      tracks: [''],
    });
  });

  it('refuses a preset or a note it cannot name', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    expect(() => {
      applyTutorialAssets(game, { sound: { instruments: [{ id: 'x', preset: 'Kazoo' }] } });
    }).toThrow('Kazoo');
    expect(() => {
      applyTutorialAssets(game, {
        sound: { sfx: { '0': { notes: [{ step: 0, pitch: 'H9', length: 1, instrument: 'x' }] } } },
      });
    }).toThrow('H9');
  });

  it('keeps the preset’s other fields in a group an instrument sets in part', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    applyTutorialAssets(game, {
      sound: { instruments: [{ id: 'Laser', preset: 'Laser', env: { release: 0.5 } }] },
    });
    const preset = INSTRUMENT_PRESETS.find((entry) => entry.name === 'Laser');
    expect(game.getInstruments().get('Laser')?.env).toEqual({
      ...preset?.settings.env,
      release: 0.5,
    });
  });
});
