import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  untracked,
} from '@angular/core';
import { type Instrument, type Note, type Pattern, VOICES } from '@naucto/engine';

import { KEY_W } from '../../../shared/sound/piano-geometry';

const RULER_H = 16;
/** 118px of lane in the design; the voice rows share what is left under the ruler. */
const LANE_TOTAL_H = 118;
const LANE_H = (LANE_TOTAL_H - RULER_H) / VOICES;

/**
 * Notes as the synth will actually sound them: a chord under an arpeggiating instrument is one
 * voice walking it, so it counts once, from its lowest note and for as long as its longest.
 */
function sounds(
  notes: readonly Note[],
  instruments: ReadonlyMap<string, Instrument>,
): readonly Note[] {
  const groups = new Map<string, Note[]>();
  for (const note of notes) {
    const key = `${note.instrument}:${String(note.step)}`;
    const held = groups.get(key);
    if (held) {
      held.push(note);
    } else {
      groups.set(key, [note]);
    }
  }
  const out: Note[] = [];
  for (const group of groups.values()) {
    const first = group[0];
    if (!first) {
      continue;
    }
    if (group.length < 2 || !((instruments.get(first.instrument)?.arp.rate ?? 0) > 0)) {
      out.push(...group);
      continue;
    }
    const root = group.reduce((low, note) => (note.pitch < low.pitch ? note : low), first);
    out.push({ ...root, length: Math.max(...group.map((note) => note.length)) });
  }
  return out;
}

/** Which voice each note lands on, the way the synth allocates them. */
function allocateVoices(
  notes: readonly Note[],
  instruments: ReadonlyMap<string, Instrument>,
): { note: Note; voice: number }[] {
  const ends = Array.from({ length: VOICES }, () => -1);
  const out: { note: Note; voice: number }[] = [];
  for (const note of [...sounds(notes, instruments)].sort((a, b) => a.step - b.step)) {
    let voice = ends.findIndex((end) => end <= note.step);
    if (voice < 0) {
      voice = ends.indexOf(Math.min(...ends));
    }
    ends[voice] = note.step + note.length;
    out.push({ note, voice });
  }
  return out;
}

interface Bar {
  key: string;
  left: number;
  top: number;
  width: number;
  colour: string;
}

/** VOICES lane under the piano roll: one row per voice, one bar per note. */
@Component({
  selector: 'nc-voices-lane',
  templateUrl: './voices-lane.component.html',
  // No vertical overflow here, so height this strip loses is height it cuts. It keeps its own and
  // leaves the squeeze to whatever it is stacked against.
  host: { class: 'block shrink-0 overflow-x-hidden border-t-3 border-line bg-panel' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class VoicesLaneComponent {
  readonly pattern = input.required<Pattern>();
  readonly instruments = input.required<Map<string, Instrument>>();
  readonly palette = input.required<readonly string[]>();
  readonly stepWidth = input(24);
  readonly playhead = input<number | null>(null);
  readonly active = input<readonly boolean[]>([]);
  readonly label = input.required<string>();
  /**
   * Where the roll above has been scrolled to, in pixels.
   *
   * The lane has no scrollbar of its own: a bar has to sit under the note that lit it, and two
   * boxes a person can scroll independently cannot promise that.
   */
  readonly scrollLeft = input(0);

  protected readonly height = LANE_TOTAL_H;
  protected readonly KEY_W = KEY_W;
  protected readonly RULER_H = RULER_H;
  protected readonly LANE_H = LANE_H;

  /** The roll's own width, so a voice lines up with the note that lit it. */
  protected readonly trackWidth = computed(() => this.pattern().steps * this.stepWidth());

  protected readonly voices = computed(() =>
    Array.from({ length: VOICES }, (_, index) => ({
      index,
      active: this.active()[index] ?? false,
    })),
  );

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    effect(() => {
      const x = this.scrollLeft();
      untracked(() => {
        this.host.nativeElement.scrollLeft = x;
      });
    });
  }

  protected readonly bars = computed<Bar[]>(() => {
    const sw = this.stepWidth();
    const pal = this.palette();
    const insts = this.instruments();
    return allocateVoices(this.pattern().notes, insts).map(({ note, voice }, i) => ({
      key: `${String(i)}:${String(note.step)}:${String(note.pitch)}`,
      left: note.step * sw,
      top: RULER_H + voice * LANE_H + 2,
      width: Math.max(2, note.length * sw - 1),
      colour: pal[insts.get(note.instrument)?.colour ?? 4] ?? pal[0] ?? 'transparent',
    }));
  });

  protected readonly playheadX = computed(() => {
    const ph = this.playhead();
    return ph === null ? null : Math.floor(ph * this.stepWidth());
  });
}
