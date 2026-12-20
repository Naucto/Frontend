import { type Signal, signal } from '@angular/core';
import {
  moveBlocks,
  type Pattern,
  patternBars,
  removeBlocks,
  setBlockRepeat,
  type Song,
  type SongBlock,
} from '@naucto/engine';

import type { SoundDeck } from '../sound-deck';
import type { TimelineEdits } from './timeline-edits';

const LEAVE_LANE = 48;
const MAX_REPEAT = 64;

export type Gesture =
  | {
      kind: 'move';
      startX: number;
      startY: number;
      x: number;
      y: number;
      ids: Set<string>;
      delta: number;
      /** Tracks moved down, negative up. */
      rows: number;
      out: boolean;
    }
  | { kind: 'grow'; id: string; startX: number; from: number; repeat: number }
  | {
      kind: 'place';
      pattern: string;
      x: number;
      y: number;
      /** The bar and the track it would land on, or null off the tracks. */
      over: number | null;
      track: number;
    }
  | { kind: 'seek' }
  | { kind: 'loop'; edge: 'start' | 'end'; at: number };

/** What a drag on the Timeline reads from the component that draws it. */
export interface TimelineGestureHost {
  song: Signal<Song>;
  barWidth: Signal<number>;
  playing: Signal<boolean>;
  end: Signal<number>;
  loopStart: Signal<number>;
  loopEnd: Signal<number>;
  /** The tracks' lanes as one box, a track every `rowHeight` pixels from its top. */
  lane(): HTMLElement | undefined;
  rowHeight: number;
  ruler(): HTMLElement | undefined;
}

/**
 * The drags of the Timeline: moving, stretching and dropping blocks, dragging a pattern in from
 * the list, the playhead and the loop edges. The gesture in progress is a signal so the blocks
 * and the loop are drawn where the pointer is before anything is written.
 */
export class TimelineGestures {
  readonly gesture = signal<Gesture | null>(null);

  constructor(
    private readonly deck: SoundDeck,
    private readonly edits: TimelineEdits,
    private readonly host: TimelineGestureHost,
  ) {}

  private get store(): SoundDeck['store'] {
    return this.deck.store;
  }

  private get head(): SoundDeck['player']['heads']['timeline'] {
    return this.deck.player.heads.timeline;
  }

  /** The track under a point of the screen, held to the tracks there are. */
  private trackAt(clientY: number): number {
    const top = this.host.lane()?.getBoundingClientRect().top ?? 0;
    const row = Math.floor((clientY - top) / this.host.rowHeight);
    return Math.max(0, Math.min(this.host.song().tracks.length - 1, row));
  }

  private barAt(clientX: number, element: HTMLElement | undefined): number {
    const rect = element?.getBoundingClientRect();
    return rect ? Math.max(0, (clientX - rect.left) / this.host.barWidth()) : 0;
  }

  onBlockDown(event: PointerEvent, block: SongBlock): void {
    if (event.button !== 0) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    const current = this.store.selectedBlocks();
    let ids: string[];
    if (event.shiftKey) {
      ids = current.includes(block.id)
        ? current.filter((id) => id !== block.id)
        : [...current, block.id];
    } else {
      ids = current.includes(block.id) ? current : [block.id];
    }
    this.store.selectBlocks(ids);
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
    const pattern = this.deck.library.patterns().get(block.pattern);
    if (pattern) {
      this.store.selectPattern(pattern.slot);
    }
    if (!ids.includes(block.id) || !this.deck.mode.canWrite()) {
      return;
    }
    this.start({
      kind: 'move',
      startX: event.clientX,
      startY: event.clientY,
      x: event.clientX,
      y: event.clientY,
      ids: new Set(ids),
      delta: 0,
      rows: 0,
      out: false,
    });
  }

  onGrowDown(event: PointerEvent, block: SongBlock): void {
    if (event.button !== 0 || !this.deck.mode.canWrite()) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    this.store.selectBlocks([block.id]);
    (event.currentTarget as HTMLElement).closest<HTMLElement>('[data-block]')?.focus({
      preventScroll: true,
    });
    this.start({
      kind: 'grow',
      id: block.id,
      startX: event.clientX,
      from: block.repeat,
      repeat: block.repeat,
    });
  }

  onLaneDown(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    (event.currentTarget as HTMLElement).focus({ preventScroll: true });
    this.store.selectBlocks([]);
    this.head.set(this.edits.snapDown(this.barAt(event.clientX, this.host.lane())));
  }

  onRulerDown(event: PointerEvent): void {
    if (event.button !== 0) {
      return;
    }
    if (this.host.playing()) {
      this.deck.player.pause();
    }
    this.head.set(this.edits.snap(this.barAt(event.clientX, this.host.ruler())));
    this.start({ kind: 'seek' });
  }

  onLoopDown(event: PointerEvent, edge: 'start' | 'end'): void {
    if (event.button !== 0 || !this.deck.mode.canWrite()) {
      return;
    }
    event.stopPropagation();
    event.preventDefault();
    this.start({
      kind: 'loop',
      edge,
      at: edge === 'start' ? this.host.loopStart() : this.host.loopEnd(),
    });
  }

  /**
   * Where an edge may go: the start keeps a step before the end, the end a step after the start.
   * A loop drawn under a finer snap can be shorter than a step; the edge's own place then stays
   * in bounds, so a key never pushes it the wrong way.
   */
  loopBounds(edge: 'start' | 'end'): { min: number; max: number } {
    const step = 1 / this.store.barDivision();
    return edge === 'start'
      ? { min: 0, max: Math.max(this.host.loopEnd() - step, this.host.loopStart()) }
      : { min: Math.min(this.host.loopStart() + step, this.host.loopEnd()), max: this.host.end() };
  }

  private writeLoop(edge: 'start' | 'end', bar: number): void {
    const at = Math.max(0, bar);
    if (edge === 'start') {
      this.edits.write((song) => ({ ...song, loopStart: at }));
      return;
    }
    this.edits.write((song) => {
      const next = { ...song };
      if (at >= this.host.end()) {
        delete next.loopEnd;
      } else {
        next.loopEnd = at;
      }
      return next;
    });
  }

  /** The arrows move an edge a step of the snap, Page Up and Page Down a bar, Home and End to its bounds. */
  onLoopKey(event: KeyboardEvent, edge: 'start' | 'end'): void {
    if (!this.deck.mode.canWrite()) {
      return;
    }
    const step = 1 / this.store.barDivision();
    const at = edge === 'start' ? this.host.loopStart() : this.host.loopEnd();
    const { min, max } = this.loopBounds(edge);
    const moves: Partial<Record<string, number>> = {
      ArrowRight: at + step,
      ArrowUp: at + step,
      ArrowLeft: at - step,
      ArrowDown: at - step,
      PageUp: at + 1,
      PageDown: at - 1,
      Home: min,
      End: max,
    };
    const wanted = moves[event.key];
    if (wanted === undefined) {
      return;
    }
    event.preventDefault();
    const next = Math.min(max, Math.max(min, wanted));
    if (next !== at) {
      this.writeLoop(edge, next);
    }
  }

  onListDown(event: PointerEvent, pattern: Pattern): void {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) {
      return;
    }
    event.preventDefault();
    this.store.selectPattern(pattern.slot);
    if (!this.deck.mode.canWrite()) {
      return;
    }
    this.start({
      kind: 'place',
      pattern: pattern.id,
      x: event.clientX,
      y: event.clientY,
      over: null,
      track: 0,
    });
  }

  private readonly onMove = (event: PointerEvent): void => {
    const gesture = this.gesture();
    const lane = this.host.lane();
    switch (gesture?.kind) {
      case 'move': {
        const starts = this.host
          .song()
          .blocks.filter((block) => gesture.ids.has(block.id))
          .map((block) => block.start);
        const delta = Math.max(
          this.edits.snap((event.clientX - gesture.startX) / this.host.barWidth()),
          -Math.min(...starts),
        );
        const rect = lane?.getBoundingClientRect();
        const out =
          !!rect &&
          (event.clientY < rect.top - LEAVE_LANE || event.clientY > rect.bottom + LEAVE_LANE);
        const tracks = this.host
          .song()
          .blocks.filter((block) => gesture.ids.has(block.id))
          .map((block) => block.track);
        const rows = Math.min(
          Math.max(
            this.trackAt(event.clientY) - this.trackAt(gesture.startY),
            -Math.min(...tracks),
          ),
          this.host.song().tracks.length - 1 - Math.max(...tracks),
        );
        this.gesture.set({ ...gesture, x: event.clientX, y: event.clientY, delta, rows, out });
        return;
      }
      case 'grow': {
        const block = this.host.song().blocks.find((each) => each.id === gesture.id);
        const pattern = block ? this.deck.library.patterns().get(block.pattern) : undefined;
        if (!block || !pattern) {
          return;
        }
        const span = patternBars(pattern) * this.host.barWidth();
        const grown = gesture.from + Math.round((event.clientX - gesture.startX) / span);
        this.gesture.set({ ...gesture, repeat: Math.max(1, Math.min(MAX_REPEAT, grown)) });
        return;
      }
      case 'place': {
        const rect = lane?.getBoundingClientRect();
        const over =
          rect && event.clientY >= rect.top && event.clientY <= rect.bottom
            ? this.edits.snapDown(this.barAt(event.clientX, lane))
            : null;
        const track = this.trackAt(event.clientY);
        this.gesture.set({ ...gesture, x: event.clientX, y: event.clientY, over, track });
        return;
      }
      case 'seek':
        this.head.set(this.edits.snap(this.barAt(event.clientX, this.host.ruler())));
        return;
      case 'loop': {
        const at = this.edits.snap(this.barAt(event.clientX, this.host.ruler()));
        const step = 1 / this.store.barDivision();
        this.gesture.set({
          ...gesture,
          at:
            gesture.edge === 'start'
              ? Math.min(at, this.host.loopEnd() - step)
              : Math.max(at, this.host.loopStart() + step),
        });
        return;
      }
      default:
        return;
    }
  };

  private readonly onUp = (): void => {
    const gesture = this.gesture();
    this.gesture.set(null);
    this.stop();
    const patterns = this.deck.library.patterns();
    switch (gesture?.kind) {
      case 'move':
        if (gesture.out) {
          this.edits.write((song) => removeBlocks(song, gesture.ids));
          this.store.selectBlocks([]);
        } else if (gesture.delta !== 0 || gesture.rows !== 0) {
          this.edits.write((song) =>
            moveBlocks(song, gesture.ids, gesture.delta, patterns, gesture.rows),
          );
        }
        return;
      case 'grow':
        if (gesture.repeat !== gesture.from) {
          this.edits.write((song) => setBlockRepeat(song, gesture.id, gesture.repeat, patterns));
        }
        return;
      case 'place':
        if (gesture.over !== null) {
          this.edits.insert(gesture.pattern, gesture.over, false, gesture.track);
        }
        return;
      case 'loop':
        this.writeLoop(gesture.edge, gesture.at);
        return;
      default:
        return;
    }
  };

  private start(gesture: Gesture): void {
    this.gesture.set(gesture);
    window.addEventListener('pointermove', this.onMove);
    window.addEventListener('pointerup', this.onUp);
    window.addEventListener('pointercancel', this.onUp);
  }

  stop(): void {
    window.removeEventListener('pointermove', this.onMove);
    window.removeEventListener('pointerup', this.onUp);
    window.removeEventListener('pointercancel', this.onUp);
  }
}
