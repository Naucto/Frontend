import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { NO_EFFECT, type SoundPort } from '../api/ports';
import { defaultApis } from '../api/registry';
import { hostTransport } from '../api/test-context';
import { EditableGame } from '../game/EditableGame';
import { RecordingBackend } from '../gfx/RecordingBackend';
import type { InputSource } from '../input/InputSource';
import type { InputState } from '../input/InputState';
import { STEP_MS } from '../loop/GameLoop';
import type { NetInvite, NetUi } from '../net/NetUi';
import { SharedTableSession } from '../net/SharedTableSession';
import { Engine } from './Engine';

const driver = { request: () => 0, cancel: () => undefined };

describe('Engine', () => {
  it('runs the starter game headlessly and moves the moon with held("right")', () => {
    const doc = new Y.Doc();
    const game = new EditableGame(doc);
    game.seedDefaults();
    const gfx = new RecordingBackend();
    let held = false;
    const source: InputSource = {
      attach: () => undefined,
      detach: () => undefined,
      poll: (state: InputState) => {
        state.press(0, state.actions.bits.get('right') ?? 0, held);
      },
    };
    const engine = new Engine({ game, gfx, inputs: [source], driver });
    expect(engine.load()).toBeNull();
    expect(engine.console.lines.map((line) => line.text)).toEqual(['Welcome to Naucto!']);
    engine.run();
    engine.tick(STEP_MS);
    // The moon is one region, so its fifth argument is where it was put on screen.
    const first = gfx.ops('drawRegion')[0]?.args[4];
    held = true;
    engine.tick(STEP_MS * 5);
    const last = gfx.ops('drawRegion').at(-1)?.args[4];
    expect(last).toBe((first as number) + 2 * 5);
    expect(engine.stats.frame).toBe(6);
    expect(gfx.frames).toBeGreaterThan(1);
    engine.destroy();
  });

  it('steps one frame at a time, pausing a running game first', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    engine.stepOnce();
    expect(engine.currentState).toBe('idle');
    expect(engine.stats.frame).toBe(0);

    engine.run();
    engine.tick(STEP_MS);
    const ran = engine.stats.frame;
    engine.stepOnce();
    expect(engine.currentState).toBe('paused');
    expect(engine.stats.frame).toBe(ran + 1);
    engine.stepOnce();
    expect(engine.stats.frame).toBe(ran + 2);
    engine.destroy();
  });

  it('halts with a structured error', () => {
    const doc = new Y.Doc();
    const game = new EditableGame(doc);
    game.seedDefaults();
    const file = game.files[0];
    file?.text.delete(0, file.text.length);
    file?.text.insert(0, 'function _update()\n  local t = nil\n  t.x = 1\nend');
    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    const errors: string[] = [];
    engine.events.on('error', (error) => errors.push(`${error.phase}:${String(error.line)}`));
    engine.run();
    expect(engine.tick(STEP_MS)).toBe(false);
    expect(engine.currentState).toBe('halted');
    expect(errors).toEqual(['update:3']);
    expect(engine.error?.file).toBe('main');
  });

  it('tells its observers each phase of a run, in order, until one stops listening', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    const seen: string[] = [];
    const timings: number[] = [];
    for (const name of [
      'load:before',
      'load:after',
      'init:after',
      'update:before',
      'update:after',
      'draw:before',
      'draw:after',
    ] as const) {
      engine.events.on(name, () => seen.push(name));
    }
    engine.events.on('state', (state) => seen.push(state));
    const stop = engine.events.on('frame:end', (timing) => {
      seen.push(`frame:end ${String(timing.frame)}`);
      timings.push(timing.updateMs, timing.drawMs, timing.scanlineMs);
    });

    engine.run();
    engine.tick(STEP_MS);
    stop();
    engine.tick(STEP_MS);

    expect(seen).toEqual([
      'load:before',
      'load:after',
      'init:after',
      'paused',
      'running',
      'update:before',
      'update:after',
      'draw:before',
      'draw:after',
      'frame:end 1',
      'update:before',
      'update:after',
      'draw:before',
      'draw:after',
    ]);
    expect(timings.every((ms) => Number.isFinite(ms) && ms >= 0)).toBe(true);
    engine.destroy();
  });

  it('gives the game the APIs it is handed, and those alone', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'print(type(gfx), type(sys))');
    const { sys } = defaultApis();
    const engine = new Engine({ game, gfx: new RecordingBackend(), driver, apis: { sys } });
    expect(engine.load()).toBeNull();
    expect(engine.console.lines.map((line) => line.text)).toEqual(['nil\ttable']);
    engine.destroy();
  });

  it('runs a game with no screen, and draws on the one attached while it runs', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      'function _init()\n' +
        '  map.set(2, 1, 7)\n' +
        '  print(gfx.get_color(0), gfx.print("abc", 0, 0))\n' +
        '  gfx.set_color(0, "#123456")\n' +
        '  print(gfx.get_color(0))\n' +
        'end\n' +
        'function _draw() gfx.clear(3) end',
    );
    const engine = new Engine({ game, driver });
    engine.run();
    expect(engine.tick(STEP_MS)).toBe(true);
    expect(engine.screenshot()).toBeNull();
    expect(engine.console.lines.map((line) => line.text)).toEqual([
      `${game.palette[0] ?? ''}\t12`,
      '#123456',
    ]);

    const screen = new RecordingBackend();
    engine.attachScreen(screen);
    expect(screen.ops('setTileOverride').map((call) => call.args)).toEqual([[2, 1, 7, 0]]);
    engine.tick(STEP_MS);
    expect(screen.ops('clear').map((call) => call.args)).toEqual([[3]]);

    engine.detachScreen();
    engine.tick(STEP_MS);
    expect(screen.ops('clear')).toHaveLength(1);
    engine.destroy();
  });

  it('hands a screen attached again the document, not what an earlier run set in it', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      'function _init()\n' +
        '  gfx.camera(5, 6) gfx.clip(1, 1, 8, 8) gfx.set_color(2, "#123456") gfx.set_col(1, 2)\n' +
        '  gfx.shift(2, 1)\n' +
        'end',
    );
    const screen = new RecordingBackend();
    const engine = new Engine({ game, gfx: screen, driver });
    expect(engine.load()).toBeNull();
    engine.detachScreen();
    expect(engine.load()).toBeNull();
    screen.calls.length = 0;

    engine.attachScreen(screen);
    expect(screen.calls.map((call) => call.op)).toEqual([
      'setFrameEffect',
      'resetPalette',
      'resetCol',
      'resetClip',
      'camera',
      'clearTileOverrides',
      'setFrameEffect',
    ]);
    expect(screen.ops('camera')[0]?.args).toEqual([0, 0]);
    // The run going on shifted its frame: the effect is the gfx API's, so it reaches the screen.
    expect(screen.ops('setFrameEffect').map((call) => call.args[0])).toEqual([
      NO_EFFECT,
      { shiftX: 2, shiftY: 1, wrap: false, blank: false },
    ]);
    engine.destroy();
  });

  it('times its steps on the clock it is given', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    let now = 0;
    const engine = new Engine({ game, driver, clock: { now: () => (now += 1) } });
    const timings: unknown[] = [];
    engine.events.on('frame:end', (timing) => timings.push(timing));
    engine.run();
    engine.tick(STEP_MS);
    expect(timings).toEqual([{ frame: 1, updateMs: 1, drawMs: 1, scanlineMs: 1 }]);
    expect(engine.stats.cpu).toBe(4 / (1000 / 60));
    engine.destroy();
  });

  it('fails the phase an observer throws in', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    engine.events.on('draw:after', () => {
      throw new Error('probe failed');
    });
    engine.run();
    expect(engine.tick(STEP_MS)).toBe(false);
    expect(engine.error).toMatchObject({ phase: 'scanline', message: 'probe failed' });
    engine.destroy();
  });

  it('blames the tab a syntax error is written in, at the line it is written on', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, '-- nothing wrong here');
    game.addFile('helpers', 'function twice(x)\n  return x *\nend');

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    const failure = engine.load();
    expect(failure?.phase).toBe('load');
    expect(failure?.file).toBe('helpers');
    expect(failure?.line).toBe(3);
  });

  it('holds the instruction budget against a game that asks for the hook to be cleared', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      'function _init() pcall(debug.sethook) end\n' +
        'function _update()\n  local n = 0\n  while true do n = n + 1 end\nend',
    );

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    expect(engine.load()).toBeNull();
    engine.run();
    expect(engine.tick(STEP_MS)).toBe(false);
    expect(engine.error?.kind).toBe('budget');
    engine.destroy();
  });

  it('runs the tabs in the order they are in, and follows when they are reordered', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'print("main")');
    const fileA = game.addFile('a.lua', 'print("a")');
    const fileB = game.addFile('b.lua', 'print("b")');

    const first = new Engine({ game, gfx: new RecordingBackend(), driver });
    expect(first.load()).toBeNull();
    expect(first.console.lines.map((line) => line.text)).toEqual(['main', 'a', 'b']);

    game.reorderFiles([fileB?.id ?? '', fileA?.id ?? '', main?.id ?? '']);
    const second = new Engine({ game, gfx: new RecordingBackend(), driver });
    expect(second.load()).toBeNull();
    expect(second.console.lines.map((line) => line.text)).toEqual(['b', 'a', 'main']);
  });

  it('blames the tab an error is written in, at the line it is written on', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, '-- nothing wrong here');
    game.addFile('broken.lua', '\n\nerror("deliberate")');

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    const failure = engine.load();
    expect(failure?.file).toBe('broken.lua');
    expect(failure?.line).toBe(3);
  });

  it('runs every tab in the order of the strip, so a later one sees what an earlier one wrote', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    game.addFile('util', 'function twice(x) return x * 2 end');
    const util = game.files.find((x) => x.name === 'util');
    if (util) {
      game.reorderFiles([util.id]);
    }
    const main = game.files.find((x) => x.name === 'main');
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'function _init() print(twice(21)) end');

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    expect(engine.load()).toBeNull();
    expect(engine.console.lines[0]?.text).toBe('42');
  });

  it('refuses require, and says why rather than blaming a nil', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    game.addFile('util', 'return {}');
    const main = game.files.find((x) => x.name === 'main');
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'local util = require("util")');

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    const failure = engine.load();
    expect(failure?.file).toBe('main');
    expect(failure?.message).toContain('require is not available');
  });

  it('re-reads the tabs, and their order, on every load and not only the first', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'print("main")');
    const fileA = game.addFile('a', 'print("a")');

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    expect(engine.load()).toBeNull();
    expect(engine.console.lines.map((line) => line.text)).toEqual(['main', 'a']);

    const edited = game.files.find((file) => file.name === 'a');
    edited?.text.delete(0, edited.text.length);
    edited?.text.insert(0, 'print("edited")');
    game.reorderFiles([fileA?.id ?? '']);

    expect(engine.load()).toBeNull();
    expect(engine.console.lines.map((line) => line.text)).toEqual(['edited', 'main']);
    engine.destroy();
  });

  it('starts the second run on an empty global table', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'leftover = 1');

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    expect(engine.load()).toBeNull();

    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'print(tostring(leftover))');
    expect(engine.load()).toBeNull();
    expect(engine.console.lines[0]?.text).toBe('nil');
    engine.destroy();
  });

  it('reads the actions of its game, and follows them as the document changes under a run', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      [
        'function _update()',
        '  print(tostring(input.held("jump")) .. " " .. tostring(input.held("a")))',
        'end',
      ].join('\n'),
    );
    const keys = new Set<string>();
    const keyboard: InputSource = {
      attach: () => undefined,
      detach: () => undefined,
      poll: (state: InputState) => {
        state.clearActions(0);
        for (const key of keys) {
          state.press(0, state.actions.keys[0].get(key) ?? 0, true);
        }
      },
    };
    const engine = new Engine({ game, gfx: new RecordingBackend(), inputs: [keyboard], driver });
    const said = (): string | undefined => {
      engine.tick(STEP_MS);

      return engine.console.lines.at(-1)?.text;
    };
    engine.run();

    keys.add('x');
    expect(said()).toBe('false true');

    game.applyPreset('platformer');
    keys.add(' ');
    expect(said()).toBe('true false');

    const jump = game.actions.find((action) => action.name === 'jump')?.id ?? '';
    game.unplugInput(jump, { kind: 'key', player: 0, key: ' ' });
    expect(said()).toBe('false false');

    game.plugInput(jump, { kind: 'key', player: 0, key: 'x' });
    expect(said()).toBe('true false');

    engine.destroy();
    game.applyPreset('classic');
    expect(engine.input.actions.bits.has('jump')).toBe(true);
  });

  it('does not hand the next run the button the last one was holding', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    expect(engine.load()).toBeNull();

    engine.input.press(0, engine.input.actions.bits.get('right') ?? 0, true);
    engine.run();
    engine.tick(STEP_MS);
    expect(engine.input.btn('right', 0)).toBe(true);

    expect(engine.load()).toBeNull();
    expect(engine.input.btn('right', 0)).toBe(false);
    engine.destroy();
  });

  it('answers the mouse with no screen to hold it: never captured, never moved', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      [
        'function _init() input.capture_mouse() end',
        'function _update()',
        '  local dx, dy = input.get_mouse_delta()',
        '  print(tostring(input.mouse_captured()), dx, dy, input.mouse_wheel(), input.get_mouse_pos())',
        'end',
      ].join('\n'),
    );
    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    engine.run();
    engine.tick(STEP_MS);
    expect(engine.console.lines.map((line) => line.text)).toEqual(['false\t0\t0\t0\tnil\tnil']);
    expect(engine.input.mouseCaptureWanted).toBe(true);
    engine.destroy();
  });

  it('never shows a held button without a position, whatever the mouse does within a step', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      [
        'function _update()',
        '  local mx, my = input.get_mouse_pos()',
        '  if input.mouse_pressed() or input.mouse_down() then gfx.pixel(mx - 1, my - 1, 7) end',
        'end',
      ].join('\n'),
    );
    // Each step's events, as a pointer source writes them between two steps.
    const steps: ((state: InputState) => void)[] = [
      (state) => {
        state.setMouse(5, 5, 1);
      },
      (state) => {
        state.setMouse(6, 6, 1);
        state.setMouse(null, null, 0);
      },
      (state) => {
        state.setMouse(7, 7, 1);
        state.setMouse(null, null, 0);
      },
      (state) => {
        state.setMouse(null, null, 1);
      },
    ];
    const source: InputSource = {
      attach: () => undefined,
      detach: () => undefined,
      poll: (state) => steps.shift()?.(state),
    };
    const engine = new Engine({ game, gfx: new RecordingBackend(), inputs: [source], driver });
    engine.run();
    for (let i = 0; i < 6; i++) {
      engine.tick(STEP_MS);
    }
    expect(engine.error).toBeNull();
    expect(engine.stats.frame).toBe(6);
    engine.destroy();
  });

  it('lets the pointer go when the game pauses or halts', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      'function _update()\n  input.capture_mouse()\n  if sys.frame() == 3 then error("boom") end\nend',
    );
    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    engine.run();
    engine.tick(STEP_MS);
    expect(engine.input.mouseCaptureWanted).toBe(true);
    engine.pause();
    expect(engine.input.mouseCaptureWanted).toBe(false);

    engine.resume();
    engine.tick(STEP_MS);
    expect(engine.input.mouseCaptureWanted).toBe(true);
    engine.tick(STEP_MS);
    expect(engine.currentState).toBe('halted');
    expect(engine.input.mouseCaptureWanted).toBe(false);
    engine.destroy();
  });

  it('hands the screen back to the document when a run ends', () => {
    const gfx = new RecordingBackend();
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      'gfx.camera(40, 40)\ngfx.clip(0, 0, 32, 32)\ngfx.set_col(1, 2)\ngfx.set_color(0, "#ff0000")',
    );

    const engine = new Engine({ game, gfx, driver });
    expect(engine.load()).toBeNull();
    expect(gfx.ops('resetPalette')).toHaveLength(0);

    engine.stop();
    expect(gfx.ops('resetPalette')).toHaveLength(1);
    expect(gfx.ops('resetCol')).toHaveLength(1);
    expect(gfx.ops('resetClip')).toHaveLength(1);
    expect(gfx.ops('setFrameEffect').at(-1)?.args).toEqual([NO_EFFECT]);
    expect(gfx.ops('camera').at(-1)?.args).toEqual([0, 0]);
    engine.destroy();
  });

  it('silences a run that is over', () => {
    let stopped = 0;
    const sound = {
      flush: () => undefined,
      clearOverrides: () => undefined,
      stopAll: () => {
        stopped += 1;
      },
    } as unknown as SoundPort;
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();

    const engine = new Engine({ game, gfx: new RecordingBackend(), sound, driver });
    expect(engine.load()).toBeNull();
    expect(stopped).toBe(0);

    engine.stop();
    expect(stopped).toBe(1);
    engine.destroy();
  });

  // A halt stops the sound engine itself, because the VM is kept for the error to be read against.
  it('silences a run that halts on an error', () => {
    let stopped = 0;
    const sound = {
      flush: () => undefined,
      clearOverrides: () => undefined,
      stopAll: () => {
        stopped += 1;
      },
    } as unknown as SoundPort;
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const file = game.files[0];
    file?.text.delete(0, file.text.length);
    file?.text.insert(0, 'function _update()\n  local t = nil\n  t.x = 1\nend');

    const engine = new Engine({ game, gfx: new RecordingBackend(), sound, driver });
    engine.run();
    expect(engine.tick(STEP_MS)).toBe(false);

    expect(engine.currentState).toBe('halted');
    expect(stopped).toBe(1);
    engine.destroy();
  });

  /**
   * Only the transitions reach the port: a second pause, or a resume of a game that is not paused,
   * asks nothing of it.
   */
  it('holds the music with the game and lets it go on with it', () => {
    const calls: string[] = [];
    const sound = {
      flush: () => undefined,
      clearOverrides: () => undefined,
      stopAll: () => {
        calls.push('stopAll');
      },
      pause: () => {
        calls.push('pause');
      },
      resume: () => {
        calls.push('resume');
      },
    } as unknown as SoundPort;
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();

    const engine = new Engine({ game, gfx: new RecordingBackend(), sound, driver });
    engine.resume();
    engine.run();
    expect(calls).toEqual([]);

    engine.pause();
    engine.pause();
    expect(calls).toEqual(['pause']);

    engine.resume();
    engine.resume();
    expect(calls).toEqual(['pause', 'resume']);

    engine.stop();
    expect(calls).toEqual(['pause', 'resume', 'stopAll']);
    engine.destroy();
  });

  it('resumes a paused game run again, sound and all, rather than only its loop', () => {
    const calls: string[] = [];
    const sound = {
      flush: () => undefined,
      clearOverrides: () => undefined,
      stopAll: () => undefined,
      pause: () => {
        calls.push('pause');
      },
      resume: () => {
        calls.push('resume');
      },
    } as unknown as SoundPort;
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();

    const engine = new Engine({ game, gfx: new RecordingBackend(), sound, driver });
    engine.run();
    engine.pause();
    engine.run();
    expect(calls).toEqual(['pause', 'resume']);
    expect(engine.currentState).toBe('running');
    engine.destroy();
  });

  // The stop inside the reload lets the music go, so the load has to hold it again before `_init`.
  it('holds the music through a reload of a paused game', () => {
    const calls: string[] = [];
    const sound = {
      flush: () => undefined,
      clearOverrides: () => undefined,
      stopAll: () => {
        calls.push('stopAll');
      },
      pause: () => {
        calls.push('pause');
      },
      resume: () => {
        calls.push('resume');
      },
    } as unknown as SoundPort;
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();

    const engine = new Engine({ game, gfx: new RecordingBackend(), sound, driver });
    engine.run();
    engine.pause();
    engine.stop();
    expect(engine.load({ hold: true })).toBeNull();
    expect(calls).toEqual(['pause', 'stopAll', 'pause']);
    expect(engine.currentState).toBe('paused');
    engine.destroy();
  });

  it('keeps what a running game changes out of the document the editors read', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const palette = [...game.palette];
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'map.set(3, 4, 9)\ngfx.set_color(0, "#ff0000")\ngfx.screen_col(1, 0)');

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    expect(engine.load()).toBeNull();
    expect(game.palette).toEqual(palette);
    const tiles = game.mapsMap.get(game.maps[0]?.id ?? '')?.get('tiles') as Y.Map<number>;
    expect(tiles.size).toBe(0);
    engine.destroy();
  });

  it('lets a game write a tile on its second map for the run, and read it back', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    game.addMap('cave', 16, 16, 'm');
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      'map.set(1, 1, 5, 2)\nprint(map.get(1, 1, 2), map.get(1, 1), map.width(2))',
    );

    const gfx = new RecordingBackend();
    const engine = new Engine({ game, gfx, driver });
    expect(engine.load()).toBeNull();
    expect(engine.console.lines.map((line) => line.text)).toEqual(['5\t0\t16']);
    expect(gfx.ops('setTileOverride').map((call) => call.args)).toEqual([[1, 1, 5, 1]]);
    expect(game.mapsMap.get('m')?.get('tiles')).toBeUndefined();
    engine.destroy();
  });

  it('reads the flags of a sprite on a second sheet, not those of the first', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    game.addSheet('more', 64, 64, 'b');
    const second = game.sheets[1];
    second?.setFlag(second.base + 3, 0b101);
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      `n = ${String((second?.base ?? 0) + 3)}\nprint(map.flag(n), map.flag(n, 2), map.flag(3))`,
    );

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    expect(engine.load()).toBeNull();
    expect(engine.console.lines.map((line) => line.text)).toEqual(['5\ttrue\t0']);
    engine.destroy();
  });

  it('blames a tab whose name holds a space, which no shape of the name could tell apart', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, '-- nothing wrong here');
    game.addFile('my helpers', '\n\nerror("deliberate")');

    const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
    const failure = engine.load();
    expect(failure?.file).toBe('my helpers');
    expect(failure?.line).toBe(3);
  });

  it('runs _scanline once per line after _draw, and a game without one gives no line its own', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'n = 0\nfunction _draw() print(n) end');

    const gfx = new RecordingBackend();
    const engine = new Engine({ game, gfx, driver });
    engine.run();
    engine.tick(STEP_MS);
    expect(gfx.ops('setLineEffect')).toHaveLength(0);
    expect(gfx.ops('setLinePalette')).toHaveLength(0);

    main?.text.insert(main.text.length, '\nfunction _scanline(y) n = n + 1 end');
    expect(engine.load()).toBeNull();
    engine.run();
    engine.tick(STEP_MS);
    engine.tick(STEP_MS);
    // `_draw` runs before the pass, so the second frame prints what the first one counted.
    expect(engine.console.lines.map((line) => line.text)).toEqual(['0', '180']);
    expect(gfx.ops('setLineEffect')).toHaveLength(360);
    engine.destroy();
  });

  it('halts on an error inside _scanline, blaming the scanline phase and the line', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, 'function _scanline(y)\n  if y == 42 then error("beam") end\nend');

    const gfx = new RecordingBackend();
    const engine = new Engine({ game, gfx, driver });
    const errors: string[] = [];
    engine.events.on('error', (error) => errors.push(`${error.phase}:${String(error.line)}`));
    engine.run();
    expect(engine.tick(STEP_MS)).toBe(false);
    expect(engine.currentState).toBe('halted');
    expect(errors).toEqual(['scanline:2']);
    expect(engine.error?.message).toContain('beam');
    expect(gfx.ops('setLineEffect')).toHaveLength(42);
    engine.destroy();
  });

  it('hands a game the session it was opened on at every run, until the launcher has none', () => {
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(
      0,
      [
        'function _init()',
        '  local invite = net.invite()',
        '  if invite then',
        '    net.join(function()',
        '      print("joined " .. invite.title .. " as " .. net.id())',
        '    end)',
        '  else',
        '    print("menu")',
        '  end',
        'end',
      ].join('\n'),
    );
    let invite: NetInvite | null = { title: 'Tag arena', host: 'ada', players: 1, maxPlayers: 4 };
    let joins = 0;
    let open = 0;
    const netUi: NetUi = {
      host: () => undefined,
      join: (onReady) => {
        joins++;
        const session = new SharedTableSession(hostTransport());
        open++;
        session.onClosed(() => {
          open--;
        });
        onReady(session);
      },
      leave: () => undefined,
    };
    const engine = new Engine({
      game,
      gfx: new RecordingBackend(),
      driver,
      netUi,
      netInvite: () => invite,
    });
    const printed = (): string[] => engine.console.lines.map((line) => line.text);

    engine.run();
    expect(printed()).toEqual(['joined Tag arena as 1']);
    expect(open).toBe(1);

    engine.stop();
    expect(open).toBe(0);
    engine.run();
    expect(printed()).toEqual(['joined Tag arena as 1']);
    expect(joins).toBe(2);

    invite = null;
    engine.stop();
    engine.run();
    expect(printed()).toEqual(['menu']);
    expect(joins).toBe(2);
    engine.destroy();
  });

  /** The scenes the API reference is illustrated with: each one has to load, draw and scan. */
  it('runs every docs demo without error', () => {
    const dir = resolve(import.meta.dirname, '../../../../e2e/docs/lua');
    for (const file of readdirSync(dir).filter((filename) => filename.endsWith('.lua'))) {
      const game = new EditableGame(new Y.Doc());
      game.seedDefaults();
      const main = game.files[0];
      main?.text.delete(0, main.text.length);
      main?.text.insert(0, readFileSync(join(dir, file), 'utf8'));
      const engine = new Engine({ game, gfx: new RecordingBackend(), driver });
      expect(engine.load(), file).toBeNull();
      engine.run();
      expect(engine.tick(STEP_MS * 3), file).toBe(true);
      expect(engine.error, file).toBeNull();
      engine.destroy();
    }
  });
});
