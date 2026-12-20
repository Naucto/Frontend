import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  linkedSignal,
  model,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoPipe } from '@jsverse/transloco';
import {
  type Instrument,
  MAX_SHEET_STEPS,
  midiToNoteName,
  type Note,
  type Pattern,
  SUBSTEPS,
} from '@naucto/engine';
import {
  type PanelBox,
  PresenceLayerComponent,
  type PresenceMark,
  type PresenceViewport,
} from '@naucto/ui';

import { ThemeService } from '../../core/theme/theme.service';
import { EditorModeService } from '../editing/editor-mode.service';
import { type Collaborator } from '../editing/presence';
import { cssVar, cursorKey } from '../pixel/pixel-tools';
import { isBlack, KEY_W, PITCH_MAX, PITCH_MIN, ROW_H, RULER_H } from './piano-geometry';
import { PianoKeysComponent } from './piano-keys.component';

export { KEY_W, PITCH_MAX, PITCH_MIN, ROW_H, RULER_H };

export const MAX_STEPS = MAX_SHEET_STEPS;
const END_GRAB = 10;

/**
 * Closest two grid lines may sit before they stop being a grid. Under it the ground between them is
 * thinner than the lines themselves and the lot reads as a filled band, which says the opposite of
 * what a grid is for.
 */
const MIN_GRID_PX = 6;

interface Drag {
  mode: 'create' | 'move' | 'resize-end' | 'resize-start';
  index: number;
  startStep: number;
  startPitch: number;
  original: Note;
}

/** A note's start and length, in steps. */
export interface NoteSpan {
  step: number;
  length: number;
}

/** A note that differs: where it was, and where it is. */
export interface NoteMark {
  key: string;
  before: Note | null;
  after: Note | null;
}

/** A marked note pressed, and where its card opens over the roll. */
export interface NotePick {
  key: string;
  x: number;
  y: number;
}

/** The cell under the roll's keyboard cursor, and the note that covers it. */
export interface RollCell {
  step: number;
  pitch: number;
  note: Note | null;
}

/** What a screen reader is told after the roll's keyboard cursor moves onto `cell`. */
export function soundCursorWords(
  translate: (key: string, params: Record<string, unknown>) => string,
  cell: RollCell | null,
): string {
  if (!cell) {
    return '';
  }
  return translate(cell.note ? 'editor.keyboard.soundAtNote' : 'editor.keyboard.soundAt', {
    pitch: midiToNoteName(cell.pitch),
    // Counted from 1, as the ruler counts.
    step: Math.round((cell.step + 1) * 100) / 100,
    n: cell.note?.length ?? 0,
  });
}

/**
 * The cell a pointer is in, as the step it starts on: floored to the snap unit, or to the finest
 * position the sequencer can sound when snapping is off. Floored, not rounded to the nearest line:
 * a note starts or ends in the cell the pointer is in, and at a coarse grain the nearest line can
 * be a whole bar away.
 */
export function cellStep(step: number, unit: number): number {
  const grain = unit || 1 / SUBSTEPS;
  return Math.floor(step / grain) * grain;
}

/**
 * How a note grows under the pointer, from the cell it was placed in or from one of its ends.
 *
 * A placed note is anchored on its cell: dragged right, its end follows the pointer; dragged left,
 * its start does and the cell stays its end — so a note is drawn from either side of where it was
 * put down. An end handle keeps the start, a start handle keeps the end, and neither lets the
 * note shrink under a unit or leave the pattern. `pointer` is the cell the pointer is in (see
 * {@link cellStep}), so a note dragged to the middle of a cell ends after that cell, not the next.
 */
export function grown(
  span: NoteSpan,
  pointer: number,
  unit: number,
  max: number,
  mode: 'create' | 'resize-end' | 'resize-start',
): NoteSpan {
  const end = span.step + span.length;
  if (mode === 'resize-start' || (mode === 'create' && pointer < span.step)) {
    const anchor = mode === 'create' ? span.step + unit : end;
    const step = Math.max(0, Math.min(pointer, anchor - unit));
    return { step, length: anchor - step };
  }
  const to = Math.max(span.step + unit, pointer + unit);
  return { step: span.step, length: Math.min(max - span.step, to - span.step) };
}

/** Numbers the rolls of a page, so each names its own keyboard hint. */
let nextRollId = 0;

/** The pattern grid: pitches down, steps across; notes are painted with their instrument's colour. */
@Component({
  selector: 'nc-piano-roll',
  imports: [PianoKeysComponent, PresenceLayerComponent, TranslocoPipe],
  templateUrl: './piano-roll.component.html',
  host: {
    class: 'block overflow-auto outline-none',
    tabindex: '0',
    role: 'application',
    '[attr.aria-label]': 'label()',
    '[attr.aria-describedby]': 'hintId',
    '(focus)': 'onFocus()',
    '(blur)': 'onBlur()',
    '(keydown)': 'onKeyDown($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PianoRollComponent {
  protected readonly KEY_W = KEY_W;
  readonly pattern = input.required<Pattern>();
  readonly instruments = input.required<Map<string, Instrument>>();
  readonly palette = input.required<readonly string[]>();
  readonly instrumentId = input<string | null>(null);
  /** Note value the grid snaps to, as its denominator; 0 places notes freely. */
  readonly snap = input<number>(16);
  readonly zoom = input(1);
  readonly playhead = input<number | null>(null);
  readonly collaborators = input<readonly Collaborator[]>([]);
  readonly label = input.required<string>();
  readonly endLabel = input('END');
  /** The notes diff mode marks, which a press picks out. */
  readonly marks = input<readonly NoteMark[]>([]);
  readonly markPicked = output<NotePick | null>();
  readonly notesChange = output<Note[]>();
  readonly stepsChange = output<number>();
  readonly audition = output<{ instrument: string; pitch: number }>();
  /**
   * A key of the side keyboard was pressed, and holds until {@link keyReleased}.
   *
   * Separate from `audition`, which is the blip a note in the roll makes when it is placed or
   * dragged: that one is over as soon as it is heard, and has no gesture to end it.
   */
  readonly keyPressed = output<{ instrument: string; pitch: number }>();
  readonly keyReleased = output();
  /** Where the pointer is, in fractional steps and pitches: unsnapped, so a cursor shown to a peer
   * moves rather than jumping a cell at a time. */
  readonly pointer = output<{ x: number; y: number } | null>();
  /** A step the head was put on, from a press or a drag in the ruler. */
  readonly seek = output<number>();
  /** The ruler gesture is over, so whatever was following the head can pick it up again. */
  readonly seekEnd = output();
  /** Told to a screen reader with the roll's name: how the keyboard drives it. */
  readonly keysHint = input('');
  /**
   * Whether the roll is driven from the keyboard: a cursor the arrows move, Space adds or removes
   * the note under it. On while the roll itself has the focus by the keyboard, or by
   * `enterKeyboard`; off on a press of the pointer, on Escape and when the focus leaves.
   */
  readonly keyboard = model(false);
  /** Escape left the keyboard mode. Where the focus goes then is the caller's to decide. */
  readonly keyboardLeft = output();
  /** Plus or minus from the keyboard: a step of zoom, in or out. */
  readonly zoomStep = output<1 | -1>();
  /** The keyboard cursor's cell, for the words read out after a move. */
  readonly cursorCell = output<RollCell | null>();
  /** The keyboard cursor's box in the roll, in CSS pixels, for a panel over it to keep clear of. */
  readonly cursorBox = signal<PanelBox | null>(null);

  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly working = signal<Note[] | null>(null);
  /**
   * The notes as last written from here, until the pattern comes back with them. The pattern is an
   * input, refreshed only when the parents are next checked: a press that lands before that (a
   * second click in the same frame) would otherwise build on the notes from before the first, and
   * its write would take the first note out.
   */
  private readonly written = linkedSignal(() => this.pattern().notes);
  private readonly fin = signal<number | null>(null);
  private finFrom: { steps: number; x: number } | null = null;
  protected readonly overEnd = signal(false);
  protected readonly steps = computed(() => this.fin() ?? this.pattern().steps);
  private readonly hoverCell = signal<{ step: number; pitch: number } | null>(null);
  private readonly keyboardCell = signal<{ step: number; pitch: number } | null>(null);
  protected readonly hintId = `piano-roll-keys-${String(nextRollId++)}`;

  /** Where the head sits and which step it is over, or null while nothing is playing. */
  protected readonly playheadAt = computed(() => {
    const ph = this.playhead();
    // `ph` is the position that is sounding, 0-based; the flag is the same step as people count
    // them, from 1.
    return ph === null ? null : { x: Math.floor(ph * this.stepW()), step: Math.floor(ph) + 1 };
  });
  /**
   * Device pixels per CSS pixel, followed rather than read once. It changes on a page zoom and on a
   * move to another screen, and a canvas that missed the change goes on drawing at the old
   * resolution until something unrelated happens to redraw it.
   */
  protected readonly dpr = signal(typeof window === 'undefined' ? 1 : window.devicePixelRatio);
  private readonly theme = inject(ThemeService);
  private readonly mode = inject(EditorModeService);
  private drag: Drag | null = null;
  /** A press in the ruler, held. Not a `Drag`: there is no note behind it to carry. */
  private seeking = false;
  private raf = 0;

  private readonly hostBox = signal({ w: 0, h: 0 });
  /** Read by whatever has to sit under this roll and stay under it. */
  readonly scrollX = signal(0);
  private readonly scrollY = signal(0);
  /**
   * A step's width in whole pixels: the same at a given zoom whatever the pattern's length, so the
   * roll shows how long the pattern is, and whole so grid lines land on pixel boundaries.
   */
  readonly stepW = computed(() => Math.round(24 * this.zoom()));
  /** As wide as the pattern, widened to the window when the window is the roomier of the two. */
  protected readonly width = computed(() =>
    Math.max(
      Math.min(MAX_STEPS, this.steps() + this.pattern().stepsPerBeat * 4) * this.stepW(),
      this.hostBox().w - KEY_W,
    ),
  );
  protected readonly height = computed(() => RULER_H + (PITCH_MAX - PITCH_MIN + 1) * ROW_H);
  protected readonly peerMarks = computed<PresenceMark[]>(() =>
    this.collaborators()
      .filter(
        (collaborator) =>
          !collaborator.isSelf &&
          collaborator.cursor?.tab.startsWith('sound') === true &&
          collaborator.cursor.scope === this.pattern().id,
      )
      .map((collaborator) => ({
        id: collaborator.clientId,
        name: collaborator.name,
        colour: collaborator.colour,
        x: (collaborator.cursor?.x ?? 0) * this.stepW(),
        y: RULER_H + (PITCH_MAX - (collaborator.cursor?.y ?? 0)) * ROW_H,
      })),
  );
  /**
   * What is on screen, in the drawn pixels the marks are placed in. The roll is taller than any
   * panel that holds it, so somebody an octave away is off the frame far more often than not.
   */
  protected readonly viewPx = computed<PresenceViewport>(() => ({
    x: this.scrollX(),
    y: this.scrollY(),
    // The sticky key column covers part of the host's width, so the visible roll is narrower by
    // that much.
    w: Math.max(0, this.hostBox().w - KEY_W),
    h: this.hostBox().h,
  }));

  constructor() {
    const onScroll = (): void => {
      const el = this.host.nativeElement;
      this.scrollX.set(el.scrollLeft);
      this.scrollY.set(el.scrollTop);
      this.placeCursorBox();
    };
    this.host.nativeElement.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) {
        this.hostBox.set({ w: rect.width, h: rect.height });
      }
    });
    ro.observe(this.host.nativeElement);
    // Re-armed after each change, because a resolution query only ever matches the ratio it was
    // built with.
    let dprQuery: MediaQueryList | null = null;
    const watchDpr = (): void => {
      dprQuery?.removeEventListener('change', watchDpr);
      this.dpr.set(window.devicePixelRatio);
      dprQuery = window.matchMedia(`(resolution: ${String(window.devicePixelRatio)}dppx)`);
      dprQuery.addEventListener('change', watchDpr, { once: true });
    };
    inject(DestroyRef).onDestroy(() => {
      this.host.nativeElement.removeEventListener('scroll', onScroll);
      ro.disconnect();
      cancelAnimationFrame(this.raf);
      dprQuery?.removeEventListener('change', watchDpr);
    });
    if (typeof window !== 'undefined') {
      watchDpr();
    }

    // Spelled out rather than left to `draw()`'s own reads, because the redraw is deferred to a
    // frame and would otherwise track nothing. Anything new that `draw()` reads has to be added
    // here too — a missing entry does not fail, it just stops repainting.
    effect(() => {
      this.canvas();
      this.pattern();
      this.hostBox();
      this.snap();
      this.theme.effective();
      this.instruments();
      this.palette();
      this.instrumentId();
      this.zoom();
      this.working();
      this.written();
      this.fin();
      this.hoverCell();
      this.keyboardCell();
      this.scrollY();
      this.dpr();
      this.marks();
      untracked(() => {
        this.requestRedraw();
      });
    });
    // A sheet opened on changes out of view is scrolled to the first of them.
    let shown = '';
    effect(() => {
      const id = this.pattern().id;
      const first = this.marks()[0];
      const note = first?.after ?? first?.before;
      untracked(() => {
        if (!note || id === shown) {
          return;
        }
        shown = id;
        const el = this.host.nativeElement;
        const at = RULER_H + (PITCH_MAX - note.pitch) * ROW_H;
        if (at < el.scrollTop + RULER_H || at > el.scrollTop + el.clientHeight - ROW_H) {
          el.scrollTop = at - el.clientHeight / 2;
        }
      });
    });
    // The cursor starts where the pointer last was, or at the first step of the middle row in view.
    effect(() => {
      const on = this.keyboard();
      untracked(() => {
        if (on && !this.keyboardCell()) {
          const el = this.host.nativeElement;
          const unit = this.snapUnit() || 1 / SUBSTEPS;
          const middle =
            PITCH_MAX - Math.floor((el.scrollTop + el.clientHeight / 2 - RULER_H) / ROW_H);
          this.moveCursor(
            this.hoverCell() ?? {
              step: cellStep(el.scrollLeft / this.stepW(), unit),
              pitch: Math.max(PITCH_MIN, Math.min(PITCH_MAX, middle)),
            },
          );
        } else if (!on && this.keyboardCell()) {
          this.keyboardCell.set(null);
          this.cursorBox.set(null);
          this.cursorCell.emit(null);
        }
      });
    });
    effect(() => {
      this.stepW();
      untracked(() => {
        this.placeCursorBox();
      });
    });
    // Start around C4 so the useful octaves are in view.
    queueMicrotask(() => {
      this.host.nativeElement.scrollTop = (PITCH_MAX - 72) * ROW_H - 120;
    });
  }

  // ---- pointer --------------------------------------------------------------

  private notes(): Note[] {
    return this.working() ?? this.written();
  }

  private canvasRect(): DOMRect {
    return this.canvas()?.nativeElement.getBoundingClientRect() ?? new DOMRect();
  }

  private cellOf(event: PointerEvent): { step: number; pitch: number } {
    const rect = this.canvasRect();
    const x = event.clientX - rect.left;
    const y = event.clientY - rect.top;
    const step = Math.max(0, x / this.stepW());
    const pitch = Math.max(
      PITCH_MIN,
      Math.min(PITCH_MAX, PITCH_MAX - Math.floor((y - RULER_H) / ROW_H)),
    );
    return { step, pitch };
  }

  /** Where a note dropped at `step` would start, and how long it would come out. */
  private newNote(step: number): NoteSpan {
    const unit = this.snapUnit();
    const length = unit || 1 / SUBSTEPS;
    return { step: Math.min(cellStep(step, unit), MAX_STEPS - length), length };
  }

  /** The same position as `cellOf`, unsnapped on both axes. */
  private pointOf(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvasRect();
    return {
      x: Math.max(0, (event.clientX - rect.left) / this.stepW()),
      y: PITCH_MAX - (event.clientY - rect.top - RULER_H) / ROW_H,
    };
  }

  /**
   * One snap unit in steps: a 1/div note lasts 4/div beats, floored at the finest position the
   * sequencer can sound.
   */
  private snapUnit(): number {
    const div = this.snap();
    if (!div) {
      return 0;
    }
    return Math.max(1 / SUBSTEPS, (4 * this.pattern().stepsPerBeat) / div);
  }

  private snapStep(step: number): number {
    const unit = this.snapUnit();
    // Free still lands on the sub-step lattice: past it the sequencer has no tick to sound from.
    return unit ? Math.round(step / unit) * unit : Math.round(step * SUBSTEPS) / SUBSTEPS;
  }

  private hit(step: number, pitch: number): number {
    const notes = this.notes();
    for (let i = notes.length - 1; i >= 0; i--) {
      const note = notes[i];
      if (note?.pitch === pitch && step >= note.step && step < note.step + note.length) {
        return i;
      }
    }
    return -1;
  }

  protected playKey(pitch: number): void {
    const inst = this.instrumentId();
    if (inst) {
      this.keyPressed.emit({ instrument: inst, pitch });
    }
  }

  private nearEnd(event: PointerEvent): boolean {
    const x = event.clientX - this.canvasRect().left;
    return Math.abs(x - this.steps() * this.stepW()) <= END_GRAB;
  }

  /** Whether the pointer is over the ruler, which rides at the top of the view rather than the roll. */
  private inRuler(event: PointerEvent): boolean {
    const rect = this.canvasRect();
    return event.clientY - rect.top - this.scrollY() < RULER_H;
  }

  protected onDown(event: PointerEvent): void {
    const { step, pitch } = this.cellOf(event);
    // Focused first: a focus the browser deems visible would turn the mode on, and the press
    // turns it off after it.
    this.host.nativeElement.focus({ preventScroll: true });
    this.keyboard.set(false);
    // A ruler press seeks and stops here: the pitch clamp would otherwise turn it into a note on
    // the top row.
    if (this.inRuler(event)) {
      if (event.button === 0 && this.mode.canWrite() && this.nearEnd(event)) {
        this.canvas()?.nativeElement.setPointerCapture(event.pointerId);
        this.finFrom = { steps: this.pattern().steps, x: event.clientX };
        this.fin.set(this.pattern().steps);
        return;
      }
      if (event.button === 0) {
        this.canvas()?.nativeElement.setPointerCapture(event.pointerId);
        this.seeking = true;
        this.seek.emit(
          Math.min(this.snapStep(step), this.pattern().steps - (this.snapUnit() || 1 / SUBSTEPS)),
        );
      }
      return;
    }
    if (this.marks().length) {
      this.pickMark(event, step, pitch);
    }
    // Past the ruler every press places, moves, stretches or removes a note.
    if (!this.mode.canWrite()) {
      return;
    }
    const index = this.hit(step, pitch);
    const notes = [...this.notes()];
    if (event.button === 2) {
      if (index >= 0) {
        notes.splice(index, 1);
        this.written.set(notes);
        this.notesChange.emit(notes);
      }
      return;
    }
    if (event.button !== 0) {
      return;
    }
    this.canvas()?.nativeElement.setPointerCapture(event.pointerId);
    if (index >= 0) {
      const note = notes[index];
      if (!note) {
        return;
      }
      const nearEnd = (note.step + note.length - step) * this.stepW() <= 6;
      const nearStart = !nearEnd && (step - note.step) * this.stepW() <= 6;
      this.drag = {
        mode: nearEnd ? 'resize-end' : nearStart ? 'resize-start' : 'move',
        index,
        startStep: step,
        startPitch: pitch,
        original: note,
      };
      this.working.set(notes);
      this.audition.emit({ instrument: note.instrument, pitch: note.pitch });
      return;
    }
    const inst = this.instrumentId();
    if (!inst) {
      return;
    }
    const { step: start, length } = this.newNote(step);
    const note: Note = { step: start, pitch, length, instrument: inst, volume: 1 };
    notes.push(note);
    this.drag = {
      mode: 'create',
      index: notes.length - 1,
      startStep: step,
      startPitch: pitch,
      original: note,
    };
    this.working.set(notes);
    this.audition.emit({ instrument: inst, pitch });
  }

  /** Turns the keyboard mode on and gives the roll the focus, for a control outside it. */
  enterKeyboard(): void {
    this.keyboard.set(true);
    this.host.nativeElement.focus({ preventScroll: true });
  }

  /** Reached with Tab rather than by a press: the keyboard drives it. */
  protected onFocus(): void {
    if (this.host.nativeElement.matches(':focus-visible')) {
      this.keyboard.set(true);
    }
  }

  protected onBlur(): void {
    this.keyboard.set(false);
  }

  protected onKeyDown(event: KeyboardEvent): void {
    const cell = this.keyboardCell();
    // The keys of the side keyboard are buttons of their own, with keys of their own.
    if (
      !this.keyboard() ||
      !cell ||
      event.target !== this.host.nativeElement ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return;
    }
    const direction = cursorKey(event.key);
    const handled = (): void => {
      // The host scrolls itself on these keys, and the editor around it plays on Space.
      event.preventDefault();
      event.stopPropagation();
    };
    const unit = this.snapUnit() || 1 / SUBSTEPS;
    if (direction && event.shiftKey && direction.x !== 0) {
      handled();
      this.stretch(cell, direction.x * unit, unit);
    } else if (direction) {
      handled();
      this.moveCursor({
        step: Math.max(0, Math.min(this.steps() - unit, cell.step + direction.x * unit)),
        pitch: Math.max(PITCH_MIN, Math.min(PITCH_MAX, cell.pitch - direction.y)),
      });
    } else if (event.key === ' ') {
      handled();
      if (!event.repeat) {
        this.toggleNote(cell);
      }
    } else if (event.key === '+' || event.key === '=' || event.key === '-') {
      handled();
      this.zoomStep.emit(event.key === '-' ? -1 : 1);
    } else if (event.key === 'Escape') {
      handled();
      this.keyboard.set(false);
      this.keyboardLeft.emit();
    }
  }

  /** Space: the note under the cursor goes, or one the snap's length is written there. */
  private toggleNote(cell: { step: number; pitch: number }): void {
    if (!this.mode.canWrite()) {
      return;
    }
    const notes = [...this.notes()];
    const index = this.hit(cell.step, cell.pitch);
    if (index >= 0) {
      notes.splice(index, 1);
    } else {
      const instrument = this.instrumentId();
      if (!instrument) {
        return;
      }
      const { step, length } = this.newNote(cell.step);
      notes.push({ step, pitch: cell.pitch, length, instrument, volume: 1 });
      this.audition.emit({ instrument, pitch: cell.pitch });
    }
    this.written.set(notes);
    this.notesChange.emit(notes);
    this.moveCursor(cell);
  }

  /** Shift with left or right: the note under the cursor ends a snap's length later or earlier. */
  private stretch(cell: { step: number; pitch: number }, delta: number, unit: number): void {
    const index = this.hit(cell.step, cell.pitch);
    const notes = [...this.notes()];
    const note = notes[index];
    // A note already a snap long, or shorter, has nothing a snap shorter to become: the pointer's
    // rule would make it a whole snap long instead.
    if (!this.mode.canWrite() || !note || (delta < 0 && note.length <= unit)) {
      return;
    }
    const end = note.step + note.length;
    const span = grown(note, end - unit + delta, unit, MAX_STEPS, 'resize-end');
    notes[index] = { ...note, length: span.length };
    this.written.set(notes);
    this.notesChange.emit(notes);
    this.moveCursor(cell);
  }

  private moveCursor(cell: { step: number; pitch: number }): void {
    this.keyboardCell.set(cell);
    const index = this.hit(cell.step, cell.pitch);
    this.cursorCell.emit({ ...cell, note: this.notes()[index] ?? null });
    this.pointer.emit({ x: cell.step, y: cell.pitch });
    // Brought into view a row and a cell clear of the edges, under the ruler and right of the keys.
    const el = this.host.nativeElement;
    const sw = this.stepW();
    const x = cell.step * sw;
    const y = RULER_H + (PITCH_MAX - cell.pitch) * ROW_H;
    const view = { w: el.clientWidth - KEY_W, h: el.clientHeight - RULER_H };
    const axis = (at: number, size: number, scroll: number, client: number): number => {
      if (at - size < scroll) {
        return Math.max(0, at - size);
      }
      return at + 2 * size > scroll + client ? at + 2 * size - client : scroll;
    };
    el.scrollTo({
      left: axis(x, sw, el.scrollLeft, view.w),
      top: axis(y - RULER_H, ROW_H, el.scrollTop, view.h),
    });
    this.placeCursorBox();
  }

  /** Where the cursor is in the roll's window, after a move, a scroll or a zoom. */
  private placeCursorBox(): void {
    const cell = this.keyboardCell();
    if (!cell) {
      return;
    }
    const el = this.host.nativeElement;
    const sw = this.stepW();
    this.cursorBox.set({
      x: KEY_W + cell.step * sw - el.scrollLeft,
      y: RULER_H + (PITCH_MAX - cell.pitch) * ROW_H - el.scrollTop,
      w: (this.snapUnit() || 1 / SUBSTEPS) * sw,
      h: ROW_H,
    });
  }

  private pickMark(event: PointerEvent, step: number, pitch: number): void {
    const held = this.marks().find((mark) =>
      [mark.after, mark.before].some(
        (note) => note?.pitch === pitch && step >= note.step && step < note.step + note.length,
      ),
    );
    if (!held) {
      return;
    }
    event.stopPropagation();
    const box = this.host.nativeElement.getBoundingClientRect();
    this.markPicked.emit({
      key: held.key,
      x: Math.min(event.clientX - box.left + 12, Math.max(0, box.width - 250)),
      y: Math.min(event.clientY - box.top + 12, Math.max(0, box.height - 130)),
    });
  }

  protected onMove(event: PointerEvent): void {
    const { step, pitch } = this.cellOf(event);
    const beat = this.pattern().stepsPerBeat;
    if (this.finFrom) {
      const moved = Math.round((event.clientX - this.finFrom.x) / this.stepW() / beat) * beat;
      this.fin.set(Math.max(beat, Math.min(MAX_STEPS, this.finFrom.steps + moved)));
      return;
    }
    this.overEnd.set(this.mode.canWrite() && this.inRuler(event) && this.nearEnd(event));
    if (this.seeking) {
      this.seek.emit(
        Math.min(this.snapStep(step), this.pattern().steps - (this.snapUnit() || 1 / SUBSTEPS)),
      );
      return;
    }
    // The cell lit under the pointer is where a note would go, so it is shown only where one can.
    const cell =
      this.drag || (this.mode.canWrite() && !this.inRuler(event))
        ? { step: this.newNote(step).step, pitch }
        : null;
    this.hoverCell.set(cell);
    this.pointer.emit(this.pointOf(event));
    const drag = this.drag;
    if (!drag) {
      return;
    }
    const notes = [...this.notes()];
    const original = drag.original;
    const max = MAX_STEPS;
    let note: Note;
    switch (drag.mode) {
      case 'create':
      case 'resize-end':
      case 'resize-start': {
        note = {
          ...original,
          ...grown(
            original,
            cellStep(step, this.snapUnit()),
            this.snapUnit() || 1 / SUBSTEPS,
            max,
            drag.mode,
          ),
        };
        break;
      }
      case 'move': {
        const ds = this.snapStep(step - drag.startStep + original.step) - original.step;
        const ns = Math.max(0, Math.min(max - original.length, original.step + ds));
        note = {
          ...original,
          step: ns,
          pitch: Math.max(
            PITCH_MIN,
            Math.min(PITCH_MAX, original.pitch + (pitch - drag.startPitch)),
          ),
        };
        if (note.pitch !== (notes[drag.index]?.pitch ?? note.pitch)) {
          this.audition.emit({ instrument: note.instrument, pitch: note.pitch });
        }
        break;
      }
    }
    notes[drag.index] = note;
    this.working.set(notes);
  }

  protected onUp(): void {
    if (this.finFrom) {
      const steps = this.fin();
      this.finFrom = null;
      this.fin.set(null);
      if (steps !== null && steps !== this.pattern().steps) {
        this.stepsChange.emit(steps);
      }
      return;
    }
    if (this.seeking) {
      this.seeking = false;
      this.seekEnd.emit();
      return;
    }
    if (!this.drag) {
      return;
    }
    this.drag = null;
    const notes = this.working();
    this.working.set(null);
    if (notes) {
      this.written.set(notes);
      this.notesChange.emit(notes);
    }
  }

  protected onLeave(): void {
    this.hoverCell.set(null);
    this.pointer.emit(null);
  }

  // ---- drawing --------------------------------------------------------------

  private requestRedraw(): void {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      this.draw();
    });
  }

  /** What was is hatched where it was; what is, framed in the colour of its kind. */
  private drawMarks(ctx: CanvasRenderingContext2D, el: HTMLElement): void {
    const sw = this.stepW();
    const box = (note: Note): [number, number, number, number] => [
      note.step * sw + 1,
      RULER_H + (PITCH_MAX - note.pitch) * ROW_H + 1,
      Math.max(3, note.length * sw - 2),
      ROW_H - 2,
    ];
    const hot = cssVar(el, '--nc-hot');
    ctx.lineWidth = 3;
    for (const { before, after } of this.marks()) {
      const moved = before && after && (before.step !== after.step || before.pitch !== after.pitch);
      if (before && (!after || moved)) {
        const [x, y, width, height] = box(before);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, y, width, height);
        ctx.clip();
        ctx.globalAlpha = 0.55;
        ctx.fillStyle = hot;
        // Squares of three pixels, a step each row: the hatch of everything that goes.
        for (let row = 0; row * 3 < height; row++) {
          for (let at = -row * 3; at < width; at += 9) {
            ctx.fillRect(x + at, y + row * 3, 3, 3);
          }
        }
        ctx.restore();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = hot;
        ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
        ctx.setLineDash([]);
      }
      if (after) {
        const [x, y, width, height] = box(after);
        ctx.strokeStyle = cssVar(el, before ? '--nc-orange' : '--nc-jade');
        ctx.strokeRect(x + 1, y + 1, Math.max(1, width - 2), height - 2);
      }
    }
    ctx.lineWidth = 1;
  }

  private draw(): void {
    const el = this.canvas()?.nativeElement;
    if (!el) {
      return;
    }
    const ctx = el.getContext('2d');
    if (!ctx) {
      return;
    }
    ctx.setTransform(this.dpr(), 0, 0, this.dpr(), 0, 0);
    const pattern = this.pattern();
    const steps = this.steps();
    const sw = this.stepW();
    const width = this.width();
    const height = this.height();
    const rows = PITCH_MAX - PITCH_MIN + 1;
    ctx.fillStyle = cssVar(el, '--nc-page');
    ctx.fillRect(0, 0, width, height);

    for (let row = 0; row < rows; row++) {
      const pitch = PITCH_MAX - row;
      const y = RULER_H + row * ROW_H;
      if (isBlack(pitch)) {
        ctx.fillStyle = cssVar(el, '--nc-inset');
        ctx.fillRect(0, y, width, ROW_H);
      }
    }
    // Grid. Every vertical line stands for the snap grain — where the next note will land — so in
    // OFF there are none at all, bars included: a line there would mark a position with no more
    // claim on a note than the space beside it. The bars stay readable off the ruler above.
    ctx.strokeStyle = cssVar(el, '--nc-line');
    ctx.beginPath();
    const unit = this.snapUnit();
    if (unit * sw >= MIN_GRID_PX) {
      for (let step = unit; step < steps; step += unit) {
        if (step % pattern.stepsPerBeat === 0) {
          continue;
        }
        ctx.moveTo(step * sw + 0.5, RULER_H);
        ctx.lineTo(step * sw + 0.5, height);
      }
    }
    for (let row = 0; row <= rows; row++) {
      ctx.moveTo(0, RULER_H + row * ROW_H + 0.5);
      ctx.lineTo(width, RULER_H + row * ROW_H + 0.5);
    }
    ctx.stroke();
    if (unit) {
      ctx.strokeStyle = cssVar(el, '--nc-line-strong');
      ctx.beginPath();
      for (let step = 0; step <= steps; step += pattern.stepsPerBeat) {
        ctx.moveTo(step * sw + 0.5, 0);
        ctx.lineTo(step * sw + 0.5, height);
      }
      ctx.stroke();
    }

    // Past the pattern's last step, the hatch a game with no cover wears — the app's mark for
    // ground that is not a surface. A note written there, or the END mark dragged, moves the edge.
    const endX = steps * sw;
    if (endX < width) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(endX, RULER_H, width - endX, height - RULER_H);
      ctx.clip();
      ctx.fillStyle = cssVar(el, '--nc-page');
      ctx.fillRect(endX, RULER_H, width - endX, height - RULER_H);
      ctx.strokeStyle = cssVar(el, '--nc-line');
      ctx.lineWidth = 6;
      ctx.beginPath();
      for (let x = endX - height; x < width + height; x += 12) {
        ctx.moveTo(x, height);
        ctx.lineTo(x + height, 0);
      }
      ctx.stroke();
      ctx.restore();
      ctx.lineWidth = 1;
    }

    // Notes.
    const pal = this.palette();
    const insts = this.instruments();
    const selected = this.instrumentId();
    for (const note of this.notes()) {
      const inst = insts.get(note.instrument);
      const colour = pal[inst?.colour ?? 4] ?? '#fff';
      const x = note.step * sw;
      const y = RULER_H + (PITCH_MAX - note.pitch) * ROW_H;
      ctx.globalAlpha = selected && note.instrument !== selected ? 0.55 : 1;
      ctx.fillStyle = colour;
      ctx.fillRect(x + 1, y + 1, Math.max(3, note.length * sw - 2), ROW_H - 2);
      ctx.globalAlpha = 1;
    }

    this.drawMarks(ctx, el);

    // The ruler is drawn at the current scroll offset, so it stays pinned while the grid scrolls
    // under it.
    const sy = this.scrollY();
    ctx.fillStyle = cssVar(el, '--nc-panel');
    ctx.fillRect(0, sy, width, RULER_H);
    ctx.font = `10px ${cssVar(el, '--font-ui')}`;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = cssVar(el, '--nc-ink-4');
    for (let step = 0; step < steps; step += pattern.stepsPerBeat) {
      ctx.fillText(String(step / pattern.stepsPerBeat + 1), step * sw + 4, sy + RULER_H / 2);
    }
    ctx.fillStyle = cssVar(el, '--nc-gold');
    ctx.fillRect(endX - 1, sy, 3, height - sy);
    const label = this.endLabel();
    const labelW = ctx.measureText(label).width + 10;
    ctx.fillRect(endX - labelW, sy + 3, labelW, RULER_H - 6);
    ctx.fillStyle = cssVar(el, '--color-on-accent');
    ctx.fillText(label, endX - labelW + 5, sy + RULER_H / 2);

    // The keyboard cursor: its row and its column, and a frame round the cell it is on.
    const kb = this.keyboardCell();
    if (kb) {
      const ky = RULER_H + (PITCH_MAX - kb.pitch) * ROW_H;
      const kw = (this.snapUnit() || 1 / SUBSTEPS) * sw;
      ctx.strokeStyle = cssVar(el, '--nc-active-ink');
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 3;
      ctx.strokeRect(1.5, ky + 1.5, width - 3, ROW_H - 3);
      ctx.strokeRect(kb.step * sw + 1.5, sy + RULER_H + 1.5, kw - 3, height - sy - RULER_H - 3);
      ctx.globalAlpha = 1;
      ctx.lineWidth = 6;
      ctx.strokeRect(kb.step * sw - 3, ky - 3, kw + 6, ROW_H + 6);
      ctx.lineWidth = 1;
    }
    // Hover cell.
    const hv = this.hoverCell();
    if (hv && !this.drag) {
      ctx.strokeStyle = cssVar(el, '--nc-ink');
      ctx.strokeRect(
        hv.step * sw + 0.5,
        RULER_H + (PITCH_MAX - hv.pitch) * ROW_H + 0.5,
        (this.snapUnit() || 1 / SUBSTEPS) * sw - 1,
        ROW_H - 1,
      );
    }
  }
}
