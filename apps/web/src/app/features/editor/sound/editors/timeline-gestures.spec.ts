import { computed, signal } from '@angular/core';
import type { Song } from '@naucto/engine';
import { describe, expect, it } from 'vitest';

import type { SoundDeck } from '../sound-deck';
import type { TimelineEdits } from './timeline-edits';
import { TimelineGestures } from './timeline-gestures';

/** A song four bars long, looped from bar 1 to its end, `division` steps a bar. */
function rig(
  canWrite = true,
  division = 1,
  start: Partial<Song> = {},
): { gestures: TimelineGestures; song: () => Song } {
  const song = signal({ loop: true, loopStart: 0, ...start } as Song);
  const deck = {
    mode: { canWrite: () => canWrite },
    store: { barDivision: () => division },
  } as unknown as SoundDeck;
  const edits = {
    write: (change: (song: Song) => Song) => {
      song.set(change(song()));
    },
  } as unknown as TimelineEdits;
  const gestures = new TimelineGestures(deck, edits, {
    song,
    barWidth: signal(48),
    playing: signal(false),
    end: signal(4),
    loopStart: computed(() => song().loopStart),
    loopEnd: computed(() => song().loopEnd ?? 4),
    lane: () => undefined,
    rowHeight: 48,
    ruler: () => undefined,
  });
  return { gestures, song };
}

const key = (name: string): KeyboardEvent => new KeyboardEvent('keydown', { key: name });

describe('TimelineGestures loop keys', () => {
  it('moves the start a step with the arrows and a bar with Page Up, within its bounds', () => {
    const { gestures, song } = rig(true, 4);
    expect(gestures.loopBounds('start')).toEqual({ min: 0, max: 3.75 });

    gestures.onLoopKey(key('ArrowRight'), 'start');
    expect(song().loopStart).toBe(0.25);

    gestures.onLoopKey(key('PageUp'), 'start');
    expect(song().loopStart).toBe(1.25);

    gestures.onLoopKey(key('ArrowLeft'), 'start');
    expect(song().loopStart).toBe(1);
  });

  it('never moves an edge backwards when the loop is shorter than a step', () => {
    const { gestures, song } = rig(true, 1, { loopStart: 2.5, loopEnd: 2.75 });
    expect(gestures.loopBounds('start').min).toBeLessThanOrEqual(gestures.loopBounds('start').max);
    expect(gestures.loopBounds('end').min).toBeLessThanOrEqual(gestures.loopBounds('end').max);

    gestures.onLoopKey(key('ArrowRight'), 'start');
    expect(song().loopStart).toBe(2.5);
    gestures.onLoopKey(key('ArrowLeft'), 'end');
    expect(song().loopEnd).toBe(2.75);
  });

  it('sends an edge to its bound with Home and End', () => {
    const { gestures, song } = rig();
    gestures.onLoopKey(key('Home'), 'end');
    expect(song().loopEnd).toBe(1);

    gestures.onLoopKey(key('End'), 'start');
    expect(song().loopStart).toBe(0);
    gestures.onLoopKey(key('End'), 'end');
    gestures.onLoopKey(key('End'), 'start');
    expect(song().loopStart).toBe(3);
    // An end at the song's end is no end of its own: the loop runs to wherever the song stops.
    expect(song().loopEnd).toBeUndefined();
  });

  it('writes nothing where the game may not be written', () => {
    const { gestures, song } = rig(false);
    gestures.onLoopKey(key('ArrowRight'), 'start');
    expect(song().loopStart).toBe(0);
  });
});
