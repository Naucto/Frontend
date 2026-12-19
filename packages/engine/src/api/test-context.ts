import { InputState } from '../input/InputState';
import type { SessionTransport } from '../net/SessionTransport';
import { EngineEventHub } from '../runtime/EngineEvents';
import type { LuaEnvironment } from '../vm/LuaEnvironment';
import type { ApiContext } from './ApiContext';
import type { GameData, GfxBackend, SysPort } from './ports';

const stub = {} as unknown;

/** An API context with everything the module under test does not reach stubbed out. */
export const makeApiContext = (
  lua: LuaEnvironment,
  overrides: Partial<ApiContext> = {},
): ApiContext => ({
  lua,
  gfx: stub as GfxBackend,
  data: stub as GameData,
  sys: stub as SysPort,
  input: new InputState(),
  events: new EngineEventHub(),
  log: () => undefined,
  print: () => undefined,
  ...overrides,
});

/** A host's transport that sends nothing and hears nothing, for a session with nobody else in it. */
export const hostTransport = (): SessionTransport => ({
  role: 'host',
  selfPlayer: 1,
  broadcastState: () => undefined,
  respondTo: () => undefined,
  sendRequest: () => undefined,
  on: () => undefined,
  off: () => undefined,
  destroy: () => undefined,
});
