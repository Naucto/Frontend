import type { ApiContext } from '../api/ApiContext';
import {
  type Clock,
  type ConsoleLevel,
  type GfxBackend,
  NO_EFFECT,
  type SoundPort,
} from '../api/ports';
import { type ApiRegistry, defaultApis } from '../api/registry';
import type { Game } from '../game/Game';
import type { GameMap } from '../game/GameMap';
import { NullScreen } from '../gfx/NullScreen';
import { buildActionTable } from '../input/ActionTable';
import type { InputSource } from '../input/InputSource';
import { InputState } from '../input/InputState';
import { ConsoleBuffer } from '../loop/ConsoleBuffer';
import { GameLoop, type LoopDriver, STEP_MS } from '../loop/GameLoop';
import { Stats } from '../loop/Stats';
import type { NetPermissions } from '../net/NetPermissions';
import type { NetInvite, NetUi } from '../net/NetUi';
import type { Destroyable } from '../types';
import { LuaEnvironment, LuaError, type LuaSample } from '../vm/LuaEnvironment';
import type { EngineError, EnginePhase } from './EngineError';
import { EngineEventHub, type EngineEvents } from './EngineEvents';
import { faultOf } from './EngineFault';

export type EngineState = 'idle' | 'running' | 'paused' | 'halted';

/** Globals the loader's chunks share, cleared once every file has run. */
const LOADER_PRELOAD = '__naucto_preload';
const LOADER_REQUIRE = '__naucto_require';
const LOADER_SOURCE = '__naucto_src';

/**
 * The loader, as the Lua chunks it evaluates in turn under the name `loader.lua`.
 *
 * `hide` takes the module system out of a game's globals, keeping private handles on the two pieces
 * the loader runs on: `package.preload`, where `register` files each tab's source under its name,
 * and `require`, which `run` calls once per tab, in tab order. `register` reads the source from
 * {@link LOADER_SOURCE}, which the host sets before each call.
 */
const LOADER = {
  chunk: 'loader.lua',
  hide: `
${LOADER_PRELOAD}, ${LOADER_REQUIRE} = package.preload, require
package, dofile, loadfile = nil, nil, nil
require = function()
  error('require is not available: files run in the order of their tabs', 2)
end
debug.sethook = function()
  error('debug.sethook is not available: the instruction budget belongs to the engine', 2)
end
`,
  register: (name: string): string =>
    `local src = ${LOADER_SOURCE}\n` +
    `${LOADER_PRELOAD}[${JSON.stringify(name)}] = function(...)\n` +
    `  local chunk, err = load(src, ${JSON.stringify(`=${name}`)})\n` +
    `  if not chunk then error(err, 0) end\n` +
    `  return chunk(...)\n` +
    `end`,
  run: (name: string): string => `${LOADER_REQUIRE}(${JSON.stringify(name)})`,
  clear: `${LOADER_PRELOAD}, ${LOADER_REQUIRE}, ${LOADER_SOURCE} = nil, nil, nil`,
} as const;

/** Optional instrumentation for isolated test runs. No observer is exposed to Lua. */
export interface EngineInspection {
  beforeLoad?: string;
  afterInit?: string;
  afterUpdate?: string;
  observe?: (frame: number, values: readonly unknown[]) => void;
  sample?: LuaSample;
  timing?: (frame: number, updateMs: number, drawMs: number, scanlineMs: number) => void;
}

export interface EngineOptions {
  inspection?: EngineInspection;
  game: Game;
  /** What the game's Lua is given; {@link defaultApis} when left out. */
  apis?: ApiRegistry;
  /** The screen drawn on; with none, the game runs on one that draws nothing (see attachScreen). */
  gfx?: GfxBackend;
  /** What the step and frame rate are timed with; `performance.now` when left out. */
  clock?: Clock;
  sound?: SoundPort;
  inputs?: InputSource[];
  /** Element that receives keyboard/mouse focus (the canvas). */
  inputTarget?: HTMLElement;
  netUi?: NetUi;
  netInvite?: () => NetInvite | null;
  netPermissions?: NetPermissions;
  driver?: LoopDriver;
  consoleCapacity?: number;
}

/**
 * Runs one game: owns the Lua VM, the fixed-step loop, the console and the input snapshot, and
 * builds the APIs it is given for each run. The app creates one Engine per game screen.
 */
export class Engine {
  readonly console: ConsoleBuffer;
  readonly stats = new Stats();
  readonly input = new InputState();
  /** Attached input devices; sources may be added or removed while the game runs. */
  private readonly sources = new Set<InputSource>();
  private readonly stopFollowingActions: () => void;

  private lua: LuaEnvironment | null = null;
  private readWatches?: () => unknown[];
  private readonly apis: ApiRegistry;
  private readonly clock: Clock;
  private screen: GfxBackend;
  private modules: Destroyable[] = [];
  private readonly loop: GameLoop;
  private state: EngineState = 'idle';
  private elapsed = 0;
  /** Per map, by id, keyed on that map's own width. */
  private readonly tileOverrides = new Map<string, Map<number, number>>();
  private readonly hub = new EngineEventHub();
  readonly events: EngineEvents = this.hub;
  private lastError: EngineError | null = null;

  constructor(private readonly opts: EngineOptions) {
    this.console = new ConsoleBuffer(opts.consoleCapacity ?? 500);
    this.apis = opts.apis ?? defaultApis();
    this.clock = opts.clock ?? { now: () => performance.now() };
    this.screen = opts.gfx ?? new NullScreen(opts.game);
    this.loop = new GameLoop(
      () => this.step(),
      () => {
        this.present();
      },
      opts.driver,
    );
    // The table follows the document, so an action edited while the game runs is read by its
    // name, and pressed by its inputs, from the next step on.
    const readActions = (): void => {
      this.input.setActions(buildActionTable(opts.game.actions));
    };
    readActions();
    this.stopFollowingActions = opts.game.onActionsChange(readActions);
    for (const src of opts.inputs ?? []) {
      this.sources.add(src);
    }
    for (const src of this.sources) {
      src.attach(opts.inputTarget ?? null, this.input);
    }
  }

  /**
   * Plug in a source after construction — a pad that appears on rotate, a second gamepad — without
   * remounting the engine. Attaching twice is a no-op.
   */
  addInputSource(source: InputSource): void {
    if (this.sources.has(source)) {
      return;
    }
    this.sources.add(source);
    source.attach(this.opts.inputTarget ?? null, this.input);
  }

  removeInputSource(source: InputSource): void {
    if (!this.sources.delete(source)) {
      return;
    }
    source.detach();
  }

  /**
   * Draws on `screen` from the next frame on. A screen keeps what a run set in it, which may be a
   * run long gone, so it starts from the document's palette, remap, clip and camera, as a run that
   * ends leaves its screen. The tiles the running game changed are handed over, and the frame
   * effect follows the gfx API, which sets it again on the screen it is told of.
   */
  attachScreen(screen: GfxBackend): void {
    this.screen = screen;
    screen.setFrameEffect(NO_EFFECT);
    screen.resetPalette();
    screen.resetCol();
    screen.resetClip();
    screen.camera(0, 0);
    screen.clearTileOverrides();
    this.opts.game.maps.forEach((map, index) => {
      for (const [cell, sprite] of this.tileOverrides.get(map.id) ?? []) {
        screen.setTileOverride(cell % map.width, Math.floor(cell / map.width), sprite, index);
      }
    });
    this.hub.emit('screen', screen);
  }

  /** Back to a screen that draws nothing. The one detached is its owner's to destroy. */
  detachScreen(): void {
    this.attachScreen(new NullScreen(this.opts.game));
  }

  get currentState(): EngineState {
    return this.state;
  }

  get error(): EngineError | null {
    return this.lastError;
  }

  /**
   * (Re)loads the game code and runs `_init`. Returns the error if any.
   *
   * `hold` is for reloading a paused game: the port is held before any game code runs, so what
   * `_init` starts waits with the game instead of playing under a frozen screen.
   */
  load({ hold = false }: { hold?: boolean } = {}): EngineError | null {
    this.teardownVm();
    this.console.clear();
    this.stats.reset();
    this.tileOverrides.clear();
    this.screen.clearTileOverrides();
    this.elapsed = 0;
    this.lastError = null;

    const inspection = this.opts.inspection;
    const lua = new LuaEnvironment(inspection?.sample);
    lua.onHostFault = (error): void => {
      this.hub.emit('fault', faultOf('internal', error));
    };
    this.lua = lua;
    // Read through on every call, so an API keeps drawing on whichever screen is attached.
    const screen = (): GfxBackend => this.screen;
    const ctx: ApiContext = {
      lua,
      events: this.hub,
      get gfx() {
        return screen();
      },
      input: this.input,
      sound: this.opts.sound,
      netUi: this.opts.netUi,
      netInvite: this.opts.netInvite,
      netPermissions: this.opts.netPermissions,
      data: {
        mapCount: () => this.opts.game.maps.length,
        mapWidth: (i) => this.opts.game.maps[i]?.width ?? 0,
        mapHeight: (i) => this.opts.game.maps[i]?.height ?? 0,
        sheetBases: (name) =>
          this.opts.game.sheets.filter((sheet) => sheet.name === name).map((sheet) => sheet.base),
        getFlag: (i) => this.opts.game.flagOf(i),
        getFlagBit: (index, bit) => this.opts.game.flagBitOf(index, bit),
        getTile: (x, y, i) => {
          const map = this.mapAt(i, x, y);
          if (!map) {
            return 0;
          }

          return this.tileOverrides.get(map.id)?.get(y * map.width + x) ?? map.getTile(x, y);
        },
        setTile: (x, y, sprite, i) => {
          const map = this.mapAt(i, x, y);
          if (!map) {
            return;
          }
          let mine = this.tileOverrides.get(map.id);
          if (!mine) {
            mine = new Map();
            this.tileOverrides.set(map.id, mine);
          }
          mine.set(y * map.width + x, sprite & 0xffff);
          this.screen.setTileOverride(x, y, sprite & 0xffff, i);
        },
      },
      sys: {
        dt: STEP_MS / 1000,
        frame: () => this.stats.frame,
        time: () => this.elapsed,
        fps: () => this.stats.fps,
      },
      log: (level, text) => {
        this.log(level, text);
      },
      print: (line) => {
        this.log('log', line);
      },
    };
    this.modules = Object.values(this.apis).map((entry) => entry.create(ctx));
    if (hold) {
      this.opts.sound?.pause();
    }

    try {
      // Each file is loaded as its own chunk under its own name, which is what makes a Lua error
      // name the tab it came from and count lines from that tab's first line.
      const files = this.opts.game.sources();
      lua.knowChunks(files.map((file) => file.name));
      lua.evaluate(LOADER.hide, LOADER.chunk);
      this.hub.emit('load:before', { lua });
      if (inspection?.beforeLoad) {
        lua.evaluate(inspection.beforeLoad, 'before-load');
      }
      if (inspection?.afterUpdate) {
        this.readWatches = lua.compile(inspection.afterUpdate, 'watch');
      }
      for (const file of files) {
        lua.setGlobalWith(LOADER_SOURCE, file.source);
        lua.evaluate(LOADER.register(file.name), LOADER.chunk);
      }
      for (const file of files) {
        lua.evaluate(LOADER.run(file.name), LOADER.chunk);
      }
      lua.evaluate(LOADER.clear, LOADER.chunk);
      this.hub.emit('load:after', { lua });
    } catch (error) {
      return this.fail('load', error);
    }
    this.screen.begin();
    try {
      lua.callGlobal('_init');
      if (inspection?.afterInit) {
        lua.evaluate(inspection.afterInit, 'setup');
      }
      this.hub.emit('init:after', { lua });
    } catch (error) {
      return this.fail('init', error);
    }
    this.setState('paused');
    return null;
  }

  run(): void {
    if (this.state === 'paused') {
      this.resume();
      return;
    }

    if (this.state === 'idle' || this.state === 'halted') {
      if (this.load()) {
        return;
      }
    }
    this.setState('running');
    this.loop.start();
  }

  pause(): void {
    if (this.state !== 'running') {
      return;
    }
    this.loop.stop();
    // The music plays in an audio graph of its own, not in the loop, so stopping the loop leaves
    // it going. Held rather than stopped: a paused game goes on from the note it was on.
    this.opts.sound?.pause();
    this.setState('paused');
  }

  resume(): void {
    if (this.state !== 'paused') {
      return;
    }
    this.opts.sound?.resume();
    this.setState('running');
    this.loop.start();
  }

  /** One fixed step; a running game is paused first, so the button also serves as a pause. */
  stepOnce(): void {
    if (this.state === 'running') {
      this.pause();
    }
    if (this.state !== 'paused') {
      return;
    }
    this.loop.stepOnce();
  }

  /** Stop and reset to idle; the game screen keeps its last frame. */
  stop(): void {
    this.loop.stop();
    this.teardownVm();
    this.setState('idle');
  }

  destroy(): void {
    this.stop();
    this.stopFollowingActions();
    for (const src of this.sources) {
      src.detach();
    }
    this.sources.clear();
    this.hub.clear();
  }

  /** Drive the loop manually (tests / headless). */
  tick(elapsedMs: number): boolean {
    return this.loop.tick(elapsedMs);
  }

  screenshot(): Uint8ClampedArray | null {
    return this.screen.screenshot();
  }

  // ---- internals ------------------------------------------------------------

  private step(): boolean {
    const lua = this.lua;
    if (!lua) {
      return false;
    }
    const t0 = this.clock.now();
    for (const src of this.sources) {
      src.poll?.(this.input);
    }
    this.input.commit();
    const inspection = this.opts.inspection;
    let updated: number;
    this.stats.frame++;
    const frame = this.stats.frame;
    this.elapsed = frame * (STEP_MS / 1000);
    try {
      this.hub.emit('update:before', frame);
      lua.callGlobal('_update');
      updated = this.clock.now();
      if (this.readWatches) {
        inspection?.observe?.(frame, this.readWatches());
      }
      this.hub.emit('update:after', frame);
    } catch (error) {
      this.fail('update', error);
      return false;
    }
    const drawStart = this.clock.now();
    this.screen.begin();
    try {
      this.hub.emit('draw:before', frame);
      lua.callGlobal('_draw');
    } catch (error) {
      this.fail('draw', error);
      return false;
    }
    const drawn = this.clock.now();
    try {
      this.hub.emit('draw:after', frame);
    } catch (error) {
      this.fail('scanline', error);
      return false;
    }
    this.opts.sound?.flush();
    const end = this.clock.now();
    this.stats.recordStep(end - t0);
    const timing = {
      frame,
      updateMs: updated - t0,
      drawMs: drawn - drawStart,
      scanlineMs: end - drawn,
    };
    inspection?.timing?.(frame, timing.updateMs, timing.drawMs, timing.scanlineMs);
    this.hub.emit('frame:end', timing);
    return true;
  }

  private present(): void {
    this.screen.present();
    this.stats.recordPresent(this.clock.now());
  }

  /**
   * The map a tile read or write names, or null when the game has no such map or the cell is off
   * it. Bounds are checked here rather than by the caller because the override key is row-major and
   * wraps: an unchecked cell off the right edge reads the next row's.
   */
  private mapAt(map: number, x: number, y: number): GameMap | null {
    const found = this.opts.game.maps[map];
    if (!found || x < 0 || x >= found.width || y < 0 || y >= found.height) {
      return null;
    }

    return found;
  }

  private log(level: ConsoleLevel, text: string): void {
    this.console.append(level, text, this.stats.frame);
  }

  private fail(phase: EnginePhase, error: unknown): EngineError {
    const message = error instanceof Error ? error.message : String(error);
    const engineError: EngineError = {
      phase,
      message,
      kind: message.includes('possible infinite loop')
        ? 'budget'
        : phase === 'load' && message.startsWith('Failed to load')
          ? 'syntax'
          : 'runtime',
    };
    if (error instanceof LuaError) {
      if (error.file !== undefined) {
        engineError.file = error.file;
      }
      if (error.line !== undefined) {
        engineError.line = error.line;
      }
      if (error.traceback !== undefined) {
        engineError.traceback = error.traceback;
      }
    }
    this.lastError = engineError;
    this.log('error', `${phase}: ${message}`);
    this.loop.stop();
    // The VM is kept for the error to be read against, so no module teardown silences the audio: it
    // is stopped here.
    this.opts.sound?.stopAll();
    this.setState('halted');
    this.hub.emit('error', engineError);
    return engineError;
  }

  private teardownVm(): void {
    for (const module of this.modules) {
      module.destroy();
    }
    this.modules = [];
    this.lua?.close();
    this.lua = null;
    this.readWatches = undefined;
  }

  private setState(state: EngineState): void {
    if (this.state === state) {
      return;
    }
    this.state = state;
    this.hub.emit('state', state);
  }
}
