import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { EditableGame } from '../game/EditableGame';
import { encodeState } from '../game/state';
import { defaultInstrument, defaultPattern, defaultSong, type Note } from '../sound/model';
import { computeChanges } from './changes';
import { mergeAccepted } from './merge';
import { mergeThreeWay } from './three-way';

const note = (step: number, pitch: number, instrument = 'lead'): Note => ({
  step,
  pitch,
  instrument,
  length: 1,
  volume: 1,
});

function game(edit: (game: EditableGame) => void = () => undefined): EditableGame {
  const held = new EditableGame(new Y.Doc());
  held.seedDefaults();
  held.setInstrument({ ...defaultInstrument('lead'), colour: 3 });
  held.setInstrument(defaultInstrument('bass', 'bass'));
  held.setPattern({
    ...defaultPattern('p'),
    steps: 32,
    notes: [note(0, 60), note(1, 62), note(2, 64), note(0, 40, 'bass')],
  });
  held.setSong(0, {
    ...defaultSong(),
    blocks: [
      { id: 'a', pattern: 'p', start: 0, repeat: 1, track: 0 },
      { id: 'b', pattern: 'p', start: 4, repeat: 2, track: 0 },
    ],
  });
  edit(held);
  return held;
}
const open = (state: Uint8Array): EditableGame => {
  const doc = new Y.Doc();
  Y.applyUpdate(doc, state);
  return new EditableGame(doc);
};

const before = game();
const after = game((held) => {
  held.setInstrument({
    ...defaultInstrument('lead'),
    colour: 3,
    osc: 'triangle',
    env: { ...defaultInstrument('lead').env, attack: 0.2 },
  });
  held.setInstrument(defaultInstrument('bell', 'bell'));
  held.setPattern({
    ...defaultPattern('p'),
    steps: 32,
    bpm: 150,
    // One moved, one gone, one added, and another instrument's.
    notes: [note(0, 60), note(1, 65), note(9, 70), note(0, 40, 'bass'), note(4, 72, 'bell')],
  });
  held.setSong(0, {
    ...defaultSong(),
    blocks: [
      { id: 'x', pattern: 'p', start: 4, repeat: 3, track: 0 },
      { id: 'y', pattern: 'p', start: 12, repeat: 1, track: 0 },
    ],
  });
});
const items = computeChanges(before, after).filter((item) => item.editor === 'sound');

describe('the changes of a sound', () => {
  it('come apart by setting, note and block', () => {
    expect(items.map((item) => [item.type, item.kind, item.key]).sort()).toEqual(
      [
        ['sound', 'NEW', 'sound:instruments:bell'],
        ['sound-block', 'DELETED', 'sound:songs:0#b:0:0'],
        ['sound-block', 'EDIT', 'sound:songs:0#b:0:4'],
        ['sound-block', 'NEW', 'sound:songs:0#b:0:12:new'],
        ['sound-field', 'EDIT', 'sound:instruments:lead#env.attack'],
        ['sound-field', 'EDIT', 'sound:instruments:lead#osc'],
        ['sound-field', 'EDIT', 'sound:patterns:p#bpm'],
        ['sound-note', 'DELETED', 'sound:patterns:p#n:lead:2:64'],
        ['sound-note', 'EDIT', 'sound:patterns:p#n:lead:1:62'],
        ['sound-note', 'NEW', 'sound:patterns:p#n:bell:4:72'],
        ['sound-note', 'NEW', 'sound:patterns:p#n:lead:9:70'],
      ].sort(),
    );
  });

  it('are none where only how it is written differs', () => {
    const rewritten = game((held) => {
      const { colour, ...rest } = { ...defaultInstrument('lead'), colour: 3 };
      held.setInstrument({ colour, ...rest, volume: rest.volume + 1e-9 });
      const pattern = held.getPatterns().get('p');
      if (pattern) {
        held.setPattern({ ...pattern, notes: [...pattern.notes].reverse() });
      }
    });
    expect(computeChanges(before, rewritten)).toEqual([]);
  });

  it('put in together make the proposed sound', () => {
    const merged = mergeAccepted(before.doc, after, items, new Set(items.map(({ key }) => key)));
    expect(computeChanges(open(merged), after)).toEqual([]);
  });

  it('put in alone leave the rest', () => {
    const kept = ['sound:patterns:p#n:lead:1:62', 'sound:instruments:lead#osc'];
    const merged = open(mergeAccepted(before.doc, after, items, new Set(kept)));
    const lead = merged.getInstruments().get('lead');
    expect([lead?.osc, lead?.env.attack, lead?.colour]).toEqual(['triangle', 0.01, 3]);
    const pattern = merged.getPatterns().get('p');
    expect(pattern?.bpm).toBe(124);
    expect(pattern?.notes).toHaveLength(4);
    expect(pattern?.notes).toContainEqual(note(1, 65));
    expect(
      computeChanges(merged, after)
        .map((item) => item.key)
        .sort(),
    ).toEqual(
      items
        .map((item) => item.key)
        .filter((key) => !kept.includes(key))
        .sort(),
    );
  });

  it('of both sides are merged where they are apart', () => {
    const latest = game((held) => {
      const lead = held.getInstruments().get('lead');
      const pattern = held.getPatterns().get('p');
      if (lead && pattern) {
        held.setInstrument({ ...lead, volume: 0.3 });
        held.setPattern({ ...pattern, notes: [...pattern.notes, note(20, 50)] });
      }
    });
    const states = { base: before, draft: after, latest };
    const { state, conflicts } = mergeThreeWay({
      base: encodeState(states.base.doc),
      draft: encodeState(states.draft.doc),
      latest: encodeState(states.latest.doc),
    });
    expect(conflicts).toEqual([]);
    const merged = open(Uint8Array.from(atob(state ?? ''), (char) => char.charCodeAt(0)));
    expect(merged.getInstruments().get('lead')).toMatchObject({ osc: 'triangle', volume: 0.3 });
    expect(merged.getPatterns().get('p')?.notes).toContainEqual(note(20, 50));
    expect(merged.getPatterns().get('p')?.notes).toContainEqual(note(1, 65));
  });
});
