import { DOCUMENT } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installSessionStorage } from '../../testing/memory-storage';
import { StaleChunkReload } from './stale-chunk-reload';

const MISSING = new TypeError(
  'Failed to fetch dynamically imported module: https://naucto.net/chunk-ABCD1234.js',
);

describe('StaleChunkReload', () => {
  const assign = vi.fn();

  /** A fresh page, as the browser gives one after a reload: same session, new memory. */
  const page = (): StaleChunkReload => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        { provide: DOCUMENT, useValue: { location: { href: 'https://naucto.net/hub', assign } } },
      ],
    });
    return TestBed.inject(StaleChunkReload);
  };

  beforeEach(() => {
    installSessionStorage();
    assign.mockReset();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('loads the address the navigation was going to', () => {
    expect(page().recover(MISSING, '/play/abc')).toBe(true);
    expect(assign).toHaveBeenCalledWith('/play/abc');
  });

  it('loads the page shown again when no navigation asked for the chunk', () => {
    expect(page().recover(new TypeError('error loading dynamically imported module: x'))).toBe(
      true,
    );
    expect(assign).toHaveBeenCalledWith('https://naucto.net/hub');
  });

  it('leaves every other error to the caller', () => {
    expect(page().recover(new TypeError('x is undefined'))).toBe(false);
    expect(page().recover('Failed to fetch dynamically imported module')).toBe(false);
    expect(assign).not.toHaveBeenCalled();
  });

  it('reloads once when the router and the error handler both hear one failure', () => {
    const reload = page();

    expect(reload.recover(MISSING, '/learn')).toBe(true);
    expect(reload.recover(MISSING)).toBe(true);
    expect(assign).toHaveBeenCalledTimes(1);
  });

  it('reports a chunk still missing on the page the reload brought, rather than looping', () => {
    page().recover(MISSING, '/learn');
    vi.advanceTimersByTime(2_000);

    expect(page().recover(MISSING, '/learn')).toBe(false);
    expect(assign).toHaveBeenCalledTimes(1);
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
