import { TestBed } from '@angular/core/testing';
import { DEFAULT_GEOMETRY } from '@naucto/engine';
import { beforeEach, describe, expect, it } from 'vitest';

import { withinBounds } from '../../../shared/pixel/pixel-tools';
import {
  MAX_ZOOM,
  MIN_ZOOM,
  stepZoom,
  toolBounds,
} from '../../../shared/pixel/sprite-canvas.component';
import { ArtStore } from './art.store';

/**
 * The canvas draws the whole sheet, so nothing about what you can see says what you may paint.
 * The lock is the only thing that does, and it is arithmetic — the drawing itself needs a 2d
 * context the test environment has not got, so the rule is tested where it is decided.
 */
describe('tool bounds', () => {
  const region = { x: 2, y: 3, w: 2, h: 1 };
  const { sheetWidth, sheetHeight } = DEFAULT_GEOMETRY;

  it('holds a tool to the region while the lock is on', () => {
    const bounds = toolBounds(region, true, sheetWidth, sheetHeight);
    expect(bounds).toEqual({ x: 16, y: 24, w: 16, h: 8 });
    expect(withinBounds(bounds, { x: 16, y: 24 })).toBe(true);
    expect(withinBounds(bounds, { x: 31, y: 31 })).toBe(true);
    // One pixel past each edge, which is where a stroke leaves the sprite it belongs to.
    expect(withinBounds(bounds, { x: 15, y: 24 })).toBe(false);
    expect(withinBounds(bounds, { x: 32, y: 24 })).toBe(false);
    expect(withinBounds(bounds, { x: 16, y: 32 })).toBe(false);
  });

  it('opens the whole sheet once the lock is off, and no further', () => {
    const bounds = toolBounds(region, false, sheetWidth, sheetHeight);
    expect(bounds).toEqual({ x: 0, y: 0, w: 128, h: 128 });
    expect(withinBounds(bounds, { x: 15, y: 24 })).toBe(true);
    expect(withinBounds(bounds, { x: 127, y: 127 })).toBe(true);
    expect(withinBounds(bounds, { x: 128, y: 0 })).toBe(false);
    expect(withinBounds(bounds, { x: -1, y: 0 })).toBe(false);
  });

  it('opens a sheet that is not square to its real corners', () => {
    const bounds = toolBounds(region, false, 256, 64);
    expect(bounds).toEqual({ x: 0, y: 0, w: 256, h: 64 });
    expect(withinBounds(bounds, { x: 255, y: 63 })).toBe(true);
    expect(withinBounds(bounds, { x: 255, y: 64 })).toBe(false);
  });
});

/** A region is dragged by its corners in the sheet map, so it arrives inverted and out of bounds. */
describe('ArtStore region', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [ArtStore] });
  });

  it('keeps a dragged region whole and on the sheet', () => {
    const store = TestBed.inject(ArtStore);

    store.setRegion({ x: 14, y: 0, w: 8, h: 1 });
    expect(store.region()).toEqual({ x: 8, y: 0, w: 8, h: 1 });

    store.setRegion({ x: -3, y: -1, w: 2, h: 2 });
    expect(store.region()).toEqual({ x: 0, y: 0, w: 2, h: 2 });

    store.setRegion({ x: 0, y: 0, w: 0, h: 99 });
    expect(store.region()).toEqual({ x: 0, y: 0, w: 1, h: 16 });
  });

  /** A sheet can shrink under a region, and a region off the sheet names sprites that are gone. */
  it('pulls the region back on when the sheet gets smaller', () => {
    const store = TestBed.inject(ArtStore);
    store.setRegion({ x: 12, y: 12, w: 2, h: 2 });

    store.setSheetSize(8, 8);

    expect(store.region()).toEqual({ x: 6, y: 6, w: 2, h: 2 });
    expect(store.sprite()).toBe(6 * 8 + 6);
  });

  it('names a region by its first cell on a sheet of any width', () => {
    const store = TestBed.inject(ArtStore);
    store.setSheetSize(32, 8);
    store.setRegion({ x: 3, y: 2, w: 1, h: 1 });

    expect(store.sprite()).toBe(2 * 32 + 3);
  });

  it('names the region by its first cell', () => {
    const store = TestBed.inject(ArtStore);
    store.setRegion({ x: 3, y: 2, w: 2, h: 2 });
    expect(store.sprite()).toBe(35);
  });

  it('drops a selection when the region moves, so it cannot outlive what it was drawn in', () => {
    const store = TestBed.inject(ArtStore);
    store.setSelection({ x: 8, y: 8, w: 4, h: 4 });
    store.setRegion({ x: 5, y: 5, w: 1, h: 1 });
    expect(store.selection()).toBeNull();
  });
});

describe('zoom steps', () => {
  it('climbs and falls through whole scales', () => {
    expect(stepZoom(10, 1)).toBe(12);
    expect(stepZoom(12, 1)).toBe(15);
    expect(stepZoom(15, 1)).toBe(18);
    expect(stepZoom(18, -1)).toBe(15);
    expect(stepZoom(15, -1)).toBe(12);
  });

  it('always moves, even where a quarter is less than one', () => {
    expect(stepZoom(1, 1)).toBe(2);
    expect(stepZoom(2, 1)).toBe(3);
    expect(stepZoom(3, -1)).toBe(2);
    expect(stepZoom(2, -1)).toBe(1);
  });

  it('lands on a whole scale from a fractional one, on the way it was going', () => {
    expect(stepZoom(5.4, 1)).toBe(6);
    expect(stepZoom(5.4, -1)).toBe(5);
  });

  it('stops at the ends', () => {
    expect(stepZoom(MIN_ZOOM, -1)).toBe(MIN_ZOOM);
    expect(stepZoom(MAX_ZOOM, 1)).toBe(MAX_ZOOM);
  });
});
