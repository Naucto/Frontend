import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { EditableGame } from '../game/EditableGame';
import { STEP_MS } from '../loop/GameLoop';
import { type EngineInspection, InspectedEngine } from './InspectedEngine';

const driver = { request: () => 0, cancel: () => undefined };

const gameOf = (source: string): EditableGame => {
  const game = new EditableGame(new Y.Doc());
  game.seedDefaults();
  game.setFileText(game.files[0]?.id ?? '', source);
  return game;
};

/** What `afterUpdate` returned at each of `frames` frames. */
const watch = (source: string, inspection: EngineInspection, frames: number): unknown[][] => {
  const seen: unknown[][] = [];
  const engine = new InspectedEngine({
    game: gameOf(source),
    driver,
    inspection: { ...inspection, observe: (frame, values) => seen.push([frame, ...values]) },
  });
  engine.run();
  for (let i = 0; i < frames; i++) {
    engine.tick(STEP_MS);
  }
  expect(engine.error).toBeNull();
  engine.destroy();
  return seen;
};

const RESEEDS = `
first = math.random()
function _init() math.randomseed(os.time()) value = math.random() end
function _update() later = math.random(1, 1000) end`;
/** Lua's `os.time` puts the date it is handed right, in the caller's own table. */
const NORMALISES =
  'local date = { year = 2000, month = 13, day = 1 } os.time(date) return date.year, date.month, date.yday';
const WATCHES = `${NORMALISES}, first, value, later, os.time(), os.clock(), os.time({ year = 2000, month = 1, day = 1, hour = 0 }), tostring(os.clock()), math.type(os.clock())`;

describe('a seeded run', () => {
  it('draws the numbers, and reads the clock, a seed written in Lua before the game would', () => {
    const seed = 42;
    // The same seed written in Lua ahead of the game's files: what the host side has to match.
    const inLua = `
math.randomseed(${String(seed)})
local realTime, frame = os.time, sys.frame
os.time = function(t)
  if t ~= nil then return realTime(t) end
  return ${String(1704067200 + (seed % 31536000))} + frame() // 60
end
os.clock = function() return frame() / 60 end`;

    const seeded = watch(RESEEDS, { seed, afterUpdate: WATCHES }, 130);
    expect(seeded).toEqual(watch(RESEEDS, { beforeLoad: inLua, afterUpdate: WATCHES }, 130));
    expect(seeded[119]?.slice(7, 9)).toEqual([1704067200 + seed + 2, 2]);
  });

  it('lets os.time put a date right in the game’s own table, as an unseeded run does', () => {
    const seeded = watch('', { seed: 3, afterUpdate: NORMALISES }, 1);
    expect(seeded).toEqual([[1, 2001, 1, 1]]);
    expect(seeded).toEqual(watch('', { afterUpdate: NORMALISES }, 1));
  });

  it('reads os.clock() as a float, as Lua does, on a whole second too', () => {
    const seen = watch(
      '',
      { seed: 1, afterUpdate: 'return math.type(os.clock()), tostring(os.clock())' },
      60,
    );
    expect(seen[59]).toEqual([60, 'float', '1.0']);
  });

  it('repeats itself, and another seed draws other numbers', () => {
    const run = (seed: number): unknown[][] => watch(RESEEDS, { seed, afterUpdate: WATCHES }, 3);
    expect(run(7)).toEqual(run(7));
    // `first`, after the frame and the three fields NORMALISES returns.
    expect(run(7)[0]?.[4]).not.toEqual(run(8)[0]?.[4]);
  });
});
