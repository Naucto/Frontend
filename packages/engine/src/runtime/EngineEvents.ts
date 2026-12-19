import type { GfxBackend } from '../api/ports';
import type { LuaEnvironment } from '../vm/LuaEnvironment';
import type { EngineState } from './Engine';
import type { EngineError } from './EngineError';
import type { EngineFault } from './EngineFault';

/** How long the phases of one step took, in milliseconds. */
interface FrameTiming {
  frame: number;
  /** From the step's start, input polling included, to the end of `_update`. */
  updateMs: number;
  drawMs: number;
  /** From the end of `_draw` to the end of the step: the beam pass and the sound flush. */
  scanlineMs: number;
}

/**
 * What the engine tells its observers, by name. The load events hand over the Lua machine of the
 * run, built and given its APIs; the step events carry the frame they belong to.
 *
 * A listener that throws in an event that sits in a phase (`load:*`, `init:after`, `update:*`,
 * `draw:*`) fails that phase as the game's own code would, which is what lets a hook stop the run
 * it watches. `frame:end`, `screen`, `state`, `error` and `fault` sit outside any phase.
 */
interface EngineEventMap {
  /** Before the game's files run. */
  'load:before': { lua: LuaEnvironment };
  /** Every file has run; `_init` has not. */
  'load:after': { lua: LuaEnvironment };
  'init:after': { lua: LuaEnvironment };
  'update:before': number;
  'update:after': number;
  'draw:before': number;
  /** `_draw` returned; a throw here fails the scanline phase, the one that follows it. */
  'draw:after': number;
  /** The step ran whole. */
  'frame:end': FrameTiming;
  /** The screen drawn on changed, and starts from the document's palette, remap, clip and camera. */
  screen: GfxBackend;
  state: EngineState;
  error: EngineError;
  /** Failures of the engine itself, never the game's own errors: see {@link EngineFault}. */
  fault: EngineFault;
}

type EngineEventName = keyof EngineEventMap;

type EngineListener<Name extends EngineEventName> = (payload: EngineEventMap[Name]) => void;

/** Emitting stays with whoever owns the hub; everyone else is handed {@link EngineEvents}. */
export class EngineEventHub {
  private readonly listeners = new Map<EngineEventName, Set<EngineListener<never>>>();

  /** Answers the call that stops listening. */
  on<Name extends EngineEventName>(name: Name, listener: EngineListener<Name>): () => void {
    let named = this.listeners.get(name);
    if (!named) {
      named = new Set();
      this.listeners.set(name, named);
    }
    named.add(listener);
    return () => {
      named.delete(listener);
    };
  }

  emit<Name extends EngineEventName>(name: Name, payload: EngineEventMap[Name]): void {
    const named = this.listeners.get(name) as Set<EngineListener<Name>> | undefined;
    named?.forEach((listener) => {
      listener(payload);
    });
  }

  clear(): void {
    this.listeners.clear();
  }
}

export type EngineEvents = Pick<EngineEventHub, 'on'>;
