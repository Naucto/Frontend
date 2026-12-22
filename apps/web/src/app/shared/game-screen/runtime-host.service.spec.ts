import { ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { defaultApis, EditableGame, type Game, WebAudioBackend } from '@naucto/engine';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { CrashReporter } from '../../core/reports/crash-reporter.service';
import { testProviders } from '../../testing/providers';
import { ActiveRuntimeService } from './active-runtime.service';
import { RuntimeHostService } from './runtime-host.service';

describe('RuntimeHostService in a browser without WebGL2', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const mountOn = (
    context: RenderingContext | null,
  ): {
    host: RuntimeHostService;
    mounted: ReturnType<RuntimeHostService['mount']>;
    report: ReturnType<typeof vi.fn>;
    handle: ReturnType<typeof vi.fn>;
  } => {
    const report = vi.fn();
    const handle = vi.fn();
    TestBed.configureTestingModule({
      providers: [
        ...testProviders(),
        RuntimeHostService,
        { provide: CrashReporter, useValue: { report } },
        { provide: ErrorHandler, useValue: { handleError: handle } },
      ],
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    const host = TestBed.inject(RuntimeHostService);
    // The game is never read: the renderer gives up before anything else is built.
    const mounted = host.mount(document.createElement('canvas'), {} as Game);
    return { host, mounted, report, handle };
  };

  it('says so instead of running', () => {
    const { host, mounted } = mountOn(null);
    expect(mounted).toBeNull();
    expect(host.unsupported()).toBe(true);
    host.play();
    expect(host.state()).toBe('idle');
  });

  it('reports no crash, since nothing in the game or the engine failed', () => {
    const { report, handle } = mountOn(null);
    expect(report).not.toHaveBeenCalled();
    expect(handle).not.toHaveBeenCalled();
  });

  /** Every call answers nothing, so the first shader cannot even be made. */
  const refusing = new Proxy({}, { get: () => () => null }) as RenderingContext;

  it('says the same where the context cannot draw the screen, and hands the error over', () => {
    const { host, mounted, handle } = mountOn(refusing);
    expect(mounted).toBeNull();
    expect(host.unsupported()).toBe(true);
    expect(handle).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ name: 'WebGlError' }));
  });

  it('does not blame a browser that drew the game and then lost its context', () => {
    const { host } = mountOn(refusing);
    host.unsupported.set(false);
    const lost = new Proxy(
      {},
      { get: (_target, key) => () => (key === 'isContextLost' ? true : null) },
    ) as RenderingContext;
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(lost);
    const canvas = host.canvas();
    expect(() => host.mount(canvas ?? document.createElement('canvas'), {} as Game)).toThrow();
    expect(host.unsupported()).toBe(false);
  });

  it('leaves any other error to its caller: it says nothing of the browser', () => {
    const drawing = new Proxy({}, { get: () => () => ({}) }) as RenderingContext;
    expect(() => mountOn(drawing)).toThrow(TypeError);
    expect(TestBed.inject(RuntimeHostService).unsupported()).toBe(false);
  });
});

describe('RuntimeHostService running a game', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const setUp = (
    code: string,
  ): { host: RuntimeHostService; game: Game; active: ActiveRuntimeService } => {
    TestBed.configureTestingModule({
      providers: [
        ...testProviders(),
        RuntimeHostService,
        { provide: CrashReporter, useValue: { report: vi.fn() } },
      ],
    });
    // jsdom has no WebGL: a context whose constants are all 0 and whose every call answers an
    // object lets the renderer build, and the game run, with nothing drawn.
    const gl = new Proxy(
      {},
      {
        get: (_target, key) =>
          typeof key === 'string' && key === key.toUpperCase() ? 0 : () => ({}),
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(gl as RenderingContext);
    // Nor any audio: a play unlocks it.
    vi.spyOn(WebAudioBackend.prototype, 'unlock').mockResolvedValue();
    const game = new EditableGame(new Y.Doc());
    game.seedDefaults();
    const main = game.files[0];
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, code);
    return {
      host: TestBed.inject(RuntimeHostService),
      game,
      active: TestBed.inject(ActiveRuntimeService),
    };
  };

  it('gives the game the APIs it is mounted with', () => {
    const { host, game } = setUp('function _init() net.host() end');
    const { gfx, map, input, sound, sys } = defaultApis();
    host.mount(document.createElement('canvas'), game, { apis: { gfx, map, input, sound, sys } });
    host.play();
    expect(host.state()).toBe('halted');
    expect(host.error()?.message).toMatch(/attempt to index a nil value \(global 'net'\)/);
    host.destroy();
  });

  it('gives it every API when mounted with none', () => {
    const { host, game } = setUp('function _init() print(type(net)) end');
    host.mount(document.createElement('canvas'), game);
    host.play();
    expect(host.lines().map((line) => line.text)).toEqual(['table']);
    host.destroy();
  });

  it('becomes the current runtime when played, not when mounted, until it is torn down', () => {
    const { host, game, active } = setUp('function _draw() end');
    host.mount(document.createElement('canvas'), game);
    expect(active.current()).toBeNull();
    host.play();
    expect(active.current()).toBe(host);
    host.destroy();
    expect(active.current()).toBeNull();
  });

  it('hands the current runtime back to one that is resumed or restarted', () => {
    const { host: first, game, active } = setUp('function _draw() end');
    const second = TestBed.runInInjectionContext(() => new RuntimeHostService());
    first.mount(document.createElement('canvas'), game);
    second.mount(document.createElement('canvas'), game);

    first.play();
    first.pause();
    second.play();
    expect(active.current()).toBe(second);
    first.resume();
    expect(active.current()).toBe(first);

    second.play();
    expect(active.current()).toBe(second);
    first.restart();
    expect(active.current()).toBe(first);

    first.destroy();
    second.destroy();
    expect(active.current()).toBeNull();
  });
});

describe('RuntimeHostService.errorCount', () => {
  it('counts the error lines only', () => {
    TestBed.configureTestingModule({ providers: [...testProviders(), RuntimeHostService] });
    const host = TestBed.inject(RuntimeHostService);
    host.lines.set(
      (['error', 'warn', 'log', 'error'] as const).map((level, id) => ({
        id,
        level,
        text: level,
        frame: 0,
        time: 0,
      })),
    );
    expect(host.errorCount()).toBe(2);
  });
});
