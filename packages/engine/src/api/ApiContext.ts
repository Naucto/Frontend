import type { EngineEvents } from '../runtime/EngineEvents';
import type { LuaEnvironment } from '../vm/LuaEnvironment';
import type { EnginePorts } from './ports';

export interface ApiContext extends EnginePorts {
  lua: LuaEnvironment;
  /** The engine's lifecycle, for an API that acts on a phase rather than on a call from Lua. */
  events: EngineEvents;
  print: (line: string) => void;
}
