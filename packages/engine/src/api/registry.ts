import type { Destroyable } from '../types';
import type { ApiContext } from './ApiContext';
import { GFX_API, GfxAPI } from './GfxAPI';
import { INPUT_API, InputAPI } from './InputAPI';
import type { LuaNamespace } from './lua-namespace';
import { MAP_API, MapAPI } from './MapAPI';
import { NET_API, NetAPI } from './NetAPI';
import { SOUND_API, SoundAPI } from './SoundAPI';
import { SYS_API, SysAPI } from './SysAPI';

/**
 * One API an engine is given: what the reference shows of it, and what a run builds of it once
 * its Lua machine exists. What `create` builds registers its own globals, and is destroyed when
 * the run ends.
 */
export interface ApiEntry {
  readonly spec: LuaNamespace<never>;
  create(ctx: ApiContext): Destroyable;
}

/** Keyed by namespace. A run builds the entries in the order they are listed. */
export type ApiRegistry = Readonly<Record<string, ApiEntry>>;

export type DefaultNamespace = 'gfx' | 'map' | 'input' | 'sound' | 'sys' | 'net';

/**
 * The APIs every game is written against, in the order the reference lists them. A fresh object
 * each call, so a derived engine replaces an entry by spreading it.
 */
export const defaultApis = (): Record<DefaultNamespace, ApiEntry> => ({
  gfx: { spec: GFX_API, create: (ctx) => new GfxAPI(ctx) },
  map: { spec: MAP_API, create: (ctx) => new MapAPI(ctx) },
  input: { spec: INPUT_API, create: (ctx) => new InputAPI(ctx) },
  sound: { spec: SOUND_API, create: (ctx) => new SoundAPI(ctx) },
  sys: { spec: SYS_API, create: (ctx) => new SysAPI(ctx) },
  net: { spec: NET_API, create: (ctx) => new NetAPI(ctx) },
});
