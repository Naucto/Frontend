import { ErrorHandler } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Game } from '@naucto/engine';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CrashReporter } from '../../core/reports/crash-reporter.service';
import { testProviders } from '../../testing/providers';
import { RuntimeHostService } from './runtime-host.service';

describe('RuntimeHostService in a browser without WebGL2', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const mountWithoutWebgl = (): {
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
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const host = TestBed.inject(RuntimeHostService);
    // The game is never read: the renderer gives up before anything else is built.
    const mounted = host.mount(document.createElement('canvas'), {} as Game);
    return { host, mounted, report, handle };
  };

  it('says so instead of running', () => {
    const { host, mounted } = mountWithoutWebgl();
    expect(mounted).toBeNull();
    expect(host.unsupported()).toBe(true);
    host.play();
    expect(host.state()).toBe('idle');
  });

  it('reports no crash, since nothing in the game or the engine failed', () => {
    const { report, handle } = mountWithoutWebgl();
    expect(report).not.toHaveBeenCalled();
    expect(handle).not.toHaveBeenCalled();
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
