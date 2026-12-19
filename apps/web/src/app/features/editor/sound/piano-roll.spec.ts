import { TestBed } from '@angular/core/testing';
import { defaultPattern, type Note } from '@naucto/engine';
import { describe, expect, it } from 'vitest';

import { installLayoutStubs, pointer } from '../../../shared/hub/testing';
import { testProviders } from '../../../testing/providers';
import { EditorModeService } from '../state/editor-mode.service';
import {
  cellStep,
  grown,
  PianoRollComponent,
  PITCH_MAX,
  ROW_H,
  RULER_H,
} from './piano-roll.component';

const placed = { step: 8, length: 1 };

describe('grown', () => {
  it('follows the pointer to the right from the placed cell', () => {
    expect(grown(placed, 11, 1, 32, 'create')).toEqual({ step: 8, length: 4 });
  });

  it('keeps one unit when the pointer stays on the placed cell', () => {
    expect(grown(placed, 8, 1, 32, 'create')).toEqual({ step: 8, length: 1 });
  });

  it('grows to the left from the placed cell, which stays its end', () => {
    expect(grown(placed, 5, 1, 32, 'create')).toEqual({ step: 5, length: 4 });
  });

  it('stops at the start of the pattern and at its end', () => {
    expect(grown(placed, -3, 1, 32, 'create')).toEqual({ step: 0, length: 9 });
    expect(grown(placed, 40, 1, 32, 'create')).toEqual({ step: 8, length: 24 });
  });

  it('works at the finest grain when snapping is off', () => {
    expect(grown({ step: 8, length: 0.25 }, 7.5, 0.25, 32, 'create')).toEqual({
      step: 7.5,
      length: 0.75,
    });
  });

  it('moves only the end from the end handle, never under a unit', () => {
    const note = { step: 4, length: 6 };
    expect(grown(note, 12, 1, 32, 'resize-end')).toEqual({ step: 4, length: 9 });
    expect(grown(note, 2, 1, 32, 'resize-end')).toEqual({ step: 4, length: 1 });
  });

  it('moves only the start from the start handle, never past the end', () => {
    const note = { step: 4, length: 6 };
    expect(grown(note, 2, 1, 32, 'resize-start')).toEqual({ step: 2, length: 8 });
    expect(grown(note, 20, 1, 32, 'resize-start')).toEqual({ step: 9, length: 1 });
  });
});

describe('cellStep', () => {
  it('floors the pointer to the cell it is in', () => {
    expect(cellStep(3.5, 1)).toBe(3);
    expect(cellStep(10, 4)).toBe(8);
  });

  it('floors to the finest sounding position when snapping is off', () => {
    expect(cellStep(3.3, 0)).toBe(3.25);
  });

  it('ends a dragged note after the cell the pointer is in, not the next one', () => {
    expect(grown({ step: 1, length: 1 }, cellStep(3.5, 1), 1, 32, 'create')).toEqual({
      step: 1,
      length: 3,
    });
  });
});

describe('PianoRollComponent', () => {
  it('keeps the first of two clicks when the second lands before the pattern comes back with it', () => {
    installLayoutStubs();
    TestBed.configureTestingModule({ providers: [...testProviders(), EditorModeService] });
    const fixture = TestBed.createComponent(PianoRollComponent);
    fixture.componentRef.setInput('pattern', defaultPattern('pattern'));
    fixture.componentRef.setInput('instruments', new Map());
    fixture.componentRef.setInput('palette', []);
    fixture.componentRef.setInput('instrumentId', 'lead');
    fixture.componentRef.setInput('label', 'Piano roll');
    fixture.detectChanges();
    const written: Note[][] = [];
    fixture.componentInstance.notesChange.subscribe((notes) => written.push(notes));
    const canvas = (fixture.nativeElement as HTMLElement).querySelector('canvas')!;

    // Two clicks in one frame, on one step: the pattern input is not given the first note between
    // them.
    for (const y of [RULER_H + 10 * ROW_H, RULER_H + 8 * ROW_H]) {
      pointer(canvas, 'pointerdown', 'mouse', { x: 30, y });
      pointer(canvas, 'pointerup', 'mouse', { x: 30, y });
    }

    expect(written.at(-1)?.map((note) => note.pitch)).toEqual([PITCH_MAX - 10, PITCH_MAX - 8]);
  });

  it('keeps a note removed when the next click lands before the pattern comes back without it', () => {
    installLayoutStubs();
    TestBed.configureTestingModule({ providers: [...testProviders(), EditorModeService] });
    const fixture = TestBed.createComponent(PianoRollComponent);
    fixture.componentRef.setInput('pattern', defaultPattern('pattern'));
    fixture.componentRef.setInput('instruments', new Map());
    fixture.componentRef.setInput('palette', []);
    fixture.componentRef.setInput('instrumentId', 'lead');
    fixture.componentRef.setInput('label', 'Piano roll');
    fixture.detectChanges();
    const written: Note[][] = [];
    fixture.componentInstance.notesChange.subscribe((notes) => written.push(notes));
    const canvas = (fixture.nativeElement as HTMLElement).querySelector('canvas')!;
    const placed = RULER_H + 10 * ROW_H;

    // Place, take away with a right click, then place another: all in one frame.
    pointer(canvas, 'pointerdown', 'mouse', { x: 30, y: placed });
    pointer(canvas, 'pointerup', 'mouse', { x: 30, y: placed });
    pointer(canvas, 'pointerdown', 'mouse', { x: 30, y: placed, button: 2 });
    pointer(canvas, 'pointerdown', 'mouse', { x: 30, y: RULER_H + 8 * ROW_H });
    pointer(canvas, 'pointerup', 'mouse', { x: 30, y: RULER_H + 8 * ROW_H });

    expect(written.at(-1)?.map((note) => note.pitch)).toEqual([PITCH_MAX - 8]);
  });
});

describe('PianoRollComponent from the keyboard', () => {
  const key = (host: HTMLElement, name: string, shiftKey = false): void => {
    host.dispatchEvent(new KeyboardEvent('keydown', { key: name, shiftKey, bubbles: true }));
  };

  it('never makes a note longer for Shift and left, even one shorter than the snap', () => {
    installLayoutStubs();
    TestBed.configureTestingModule({ providers: [...testProviders(), EditorModeService] });
    const fixture = TestBed.createComponent(PianoRollComponent);
    fixture.componentRef.setInput('pattern', defaultPattern('pattern'));
    fixture.componentRef.setInput('instruments', new Map());
    fixture.componentRef.setInput('palette', []);
    fixture.componentRef.setInput('instrumentId', 'lead');
    fixture.componentRef.setInput('label', 'Piano roll');
    // Snap off: Space writes a note of the finest length.
    fixture.componentRef.setInput('snap', 0);
    fixture.detectChanges();
    const written: Note[][] = [];
    fixture.componentInstance.notesChange.subscribe((notes) => written.push(notes));
    const host = fixture.nativeElement as HTMLElement;
    // jsdom lays nothing out, so it scrolls nothing either.
    host.scrollTo = (): void => undefined;
    fixture.componentInstance.enterKeyboard();
    fixture.detectChanges();

    key(host, ' ');
    const short = written.at(-1)?.[0]?.length ?? 0;
    expect(short).toBeLessThan(1);
    // Then a quarter-note snap: a step of it is longer than the note.
    fixture.componentRef.setInput('snap', 4);
    fixture.detectChanges();
    key(host, 'ArrowLeft', true);
    expect(written.at(-1)?.[0]?.length).toBe(short);
    key(host, 'ArrowRight', true);
    expect(written.at(-1)?.[0]?.length).toBeGreaterThan(short);
  });
});
