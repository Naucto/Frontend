import { type ApiEntry, defaultApis } from '../api/registry';
import { Engine, type EngineOptions } from '../runtime/Engine';
import { type LuaCallable, LuaFloat, type LuaSample } from '../vm/LuaEnvironment';

/** Instrumentation for isolated test runs. No observer is exposed to Lua. */
export interface EngineInspection {
  /** Lua run once the APIs exist, before the game's files. */
  beforeLoad?: string;
  /** Lua run after `_init`. */
  afterInit?: string;
  /** Lua compiled at load and run after each `_update`; what it returns goes to `observe`. */
  afterUpdate?: string;
  observe?: (frame: number, values: readonly unknown[]) => void;
  sample?: LuaSample;
  timing?: (frame: number, updateMs: number, drawMs: number, scanlineMs: number) => void;
  /**
   * Makes a run repeat itself: `math.random` is seeded with it before the game's files run,
   * `os.time()` reads a date drawn from it plus the seconds played, and `os.clock()` the seconds
   * played, both counted in frames.
   */
  seed?: number;
}

/** 2024-01-01T00:00:00Z, the first date a seeded `os.time()` can read. */
const SEEDED_EPOCH = 1704067200;
const YEAR_SECONDS = 31536000;
/** Where the host's seeded seconds wait for the closure below to take them, then go. */
const SEEDED_SECONDS = '__naucto_seeded_seconds';

/**
 * Lua's `os.time` with a date passed normalises the game's own table in place (month 13 becomes
 * January of the next year), which a call through the host would do on a copy; so the real one is
 * kept in a closure, and only the date without one is answered by the host.
 */
const SEEDED_TIME = `
local realTime, seconds = os.time, ${SEEDED_SECONDS}
os.time = function(date)
  if date ~= nil then return realTime(date) end
  return seconds()
end
${SEEDED_SECONDS} = nil`;

/**
 * `sys` as `entry` builds it, with Lua's own clock and randomness tied to the frame: a game that
 * reseeds from `os.time()` while it loads a level then draws the same numbers every run.
 */
const seeded = (entry: ApiEntry, seed: number): ApiEntry => ({
  spec: entry.spec,
  create: (ctx) => {
    const api = entry.create(ctx);
    const lua = ctx.lua;
    (lua.getField('math', 'randomseed') as LuaCallable)(seed);
    // Floored, as Lua's `%` is, so a negative seed still lands within the year.
    const epoch = SEEDED_EPOCH + (((seed % YEAR_SECONDS) + YEAR_SECONDS) % YEAR_SECONDS);
    lua.setGlobalWith(SEEDED_SECONDS, () => epoch + Math.floor(ctx.sys.frame() / 60));
    lua.evaluate(SEEDED_TIME, 'seeded-time');
    lua.setField('os', 'clock', () => new LuaFloat(ctx.sys.frame() / 60));
    return api;
  },
});

/**
 * The engine a tool checks a game in: the base engine, with Lua run at the hooks of a run, what
 * that Lua returns handed to `observe` after each update, the phase timings and the profiler's
 * samples, and a seeded clock when asked for one. Only the hooks and the `sys` entry change; the
 * game runs on the APIs it would get anywhere.
 */
export class InspectedEngine extends Engine {
  private readWatches?: () => unknown[];

  constructor({ inspection = {}, ...opts }: EngineOptions & { inspection?: EngineInspection }) {
    const apis = opts.apis ?? defaultApis();
    super(
      inspection.seed === undefined
        ? opts
        : {
            ...opts,
            apis: { ...apis, sys: seeded(apis.sys ?? defaultApis().sys, inspection.seed) },
          },
    );
    const { beforeLoad, afterInit, afterUpdate, observe, sample, timing } = inspection;
    this.events.on('load:before', ({ lua }) => {
      if (sample) {
        lua.profile(sample);
      }
      if (beforeLoad) {
        lua.evaluate(beforeLoad, 'before-load');
      }
      this.readWatches = afterUpdate ? lua.compile(afterUpdate, 'watch') : undefined;
    });
    if (afterInit) {
      this.events.on('init:after', ({ lua }) => {
        lua.evaluate(afterInit, 'setup');
      });
    }
    this.events.on('update:after', (frame) => {
      if (this.readWatches) {
        observe?.(frame, this.readWatches());
      }
    });
    if (timing) {
      this.events.on('frame:end', ({ frame, updateMs, drawMs, scanlineMs }) => {
        timing(frame, updateMs, drawMs, scanlineMs);
      });
    }
  }
}
