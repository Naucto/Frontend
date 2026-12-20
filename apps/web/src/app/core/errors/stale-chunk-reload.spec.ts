import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { ToastService } from '@naucto/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installSessionStorage } from '../../testing/memory-storage';
import { StaleChunkReload } from './stale-chunk-reload';

const MISSING = new TypeError(
  'Failed to fetch dynamically imported module: https://naucto.net/chunk-ABCD1234.js',
);

/** What a `@defer` block whose chunk is gone throws in a production build. */
const DEFER_MISSING = Object.assign(new Error('NG0750'), { code: -750 });

describe('StaleChunkReload', () => {
  const assign = vi.fn();
  const reload = vi.fn();
  const show = vi.fn();

  /** A fresh page, as the browser gives one after a reload: same session, new memory. */
  const page = (): StaleChunkReload => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        {
          provide: DOCUMENT,
          useValue: { location: { href: 'https://naucto.net/hub', assign, reload } },
        },
        { provide: ToastService, useValue: { show } },
        { provide: TranslocoService, useValue: { translate: (key: string) => key } },
      ],
    });
    return TestBed.inject(StaleChunkReload);
  };

  beforeEach(() => {
    installSessionStorage();
    assign.mockReset();
    reload.mockReset();
    show.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads the address a navigation was going to', () => {
    expect(page().recover(MISSING, '/play/abc')).toBe(true);
    expect(assign).toHaveBeenCalledWith('/play/abc');
    expect(show).not.toHaveBeenCalled();
  });

  it('only offers a reload when no navigation asked for the chunk, once per page', () => {
    const shown = page();

    expect(shown.recover(new TypeError('error loading dynamically imported module: x'))).toBe(true);
    expect(shown.recover(MISSING)).toBe(true);

    expect(assign).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledExactlyOnceWith('update.text', 'info', expect.any(Number), {
      title: 'update.title',
      action: { label: 'update.reload', run: expect.any(Function) },
    });
    (show.mock.lastCall?.[3] as { action: { run: () => void } }).action.run();
    expect(reload).toHaveBeenCalledOnce();
  });

  it('takes a deferred block whose chunk is gone for a missing chunk', () => {
    expect(page().recover(DEFER_MISSING)).toBe(true);
    expect(show).toHaveBeenCalledOnce();
    expect(assign).not.toHaveBeenCalled();
  });

  it('leaves every other error to the caller', () => {
    expect(page().recover(new TypeError('x is undefined'))).toBe(false);
    expect(page().recover('Failed to fetch dynamically imported module')).toBe(false);
    expect(page().recover(Object.assign(new Error('NG0100'), { code: -100 }))).toBe(false);
    expect(assign).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });

  it('reloads once, without a toast, when the router and the error handler both hear one failure', () => {
    const reloading = page();

    expect(reloading.recover(MISSING, '/learn')).toBe(true);
    expect(reloading.recover(MISSING)).toBe(true);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(show).not.toHaveBeenCalled();
  });

  it('leaves a chunk still missing on the page the reload brought to be reported, rather than looping', () => {
    page().recover(MISSING, '/learn');
    vi.advanceTimersByTime(2_000);
    const reloaded = page();

    expect(reloaded.recover(MISSING, '/learn')).toBe(false);
    expect(reloaded.recover(MISSING)).toBe(false);
    expect(assign).toHaveBeenCalledTimes(1);
    expect(show).not.toHaveBeenCalled();
  });

  it('tries again once the last reload is long past', () => {
    page().recover(MISSING, '/learn');
    vi.advanceTimersByTime(60_000);

    expect(page().recover(MISSING, '/hub')).toBe(true);
    expect(assign).toHaveBeenLastCalledWith('/hub');
  });

  it('does not reload where the session keeps nothing, which could not stop a loop', () => {
    Object.defineProperty(globalThis, 'sessionStorage', {
      value: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      configurable: true,
    });

    expect(page().recover(MISSING, '/learn')).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });
});
