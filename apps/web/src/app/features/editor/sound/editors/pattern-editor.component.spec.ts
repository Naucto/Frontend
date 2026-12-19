import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { Note, Pattern } from '@naucto/engine';
import { describe, expect, it } from 'vitest';

import { DiffStore } from '../../diff/diff.store';
import { SoundDeck } from '../sound-deck';
import { PatternEditorComponent } from './pattern-editor.component';

/** The editor's view of a slot, read without its template. */
class Probe extends PatternEditorComponent {
  current(): Pattern {
    return this.pattern();
  }
  place(notes: Note[]): void {
    this.setNotes(notes);
  }
}

describe('PatternEditorComponent', () => {
  it('hands out a new blank once an empty slot was written, so an undo back to empty starts clean', () => {
    const patterns = signal(new Map<string, Pattern>());
    const deck = {
      store: { patternSlot: signal(3) },
      library: {
        patterns,
        putPattern: (pattern: Pattern) => {
          patterns.set(new Map([[pattern.id, pattern]]));
        },
        setPatternNotes: () => undefined,
      },
    } as unknown as SoundDeck;
    TestBed.configureTestingModule({
      providers: [
        { provide: SoundDeck, useValue: deck },
        { provide: DiffStore, useValue: {} },
      ],
    });
    TestBed.overrideComponent(Probe, { set: { template: '', imports: [] } });
    const editor = TestBed.createComponent(Probe).componentInstance;

    const blank = editor.current();
    editor.place([[0, 60, 1, 'lead'] as unknown as Note]);
    // An undo takes the stored pattern away again.
    patterns.set(new Map());

    // The roll's notes follow the pattern it is given: the same blank would let it keep the note
    // the undo removed, and write it back at the next click.
    expect(editor.current()).not.toBe(blank);
    expect(editor.current().notes).toEqual([]);
  });
});
