import { signal } from '@angular/core';
import {
  type AudioBackend,
  BEATS_PER_BAR,
  C4,
  defaultInstrument,
  type Game,
  type Instrument,
  type NoteSheet,
  type Song,
  SoundEngine,
  VOICES,
  WebAudioBackend,
} from '@naucto/engine';

/** What the transport plays and follows a head for: a music's blocks, a pattern, a sound effect. */
export type SoundSource = 'timeline' | 'patterns' | 'sfx';

/** The metronome as the player clicks it, `division` clicks a beat. */
export interface Metronome {
  division: number;
  accent: boolean;
  countIn: boolean;
  volume: number;
}

const HELD_CHANNEL = VOICES - 1;

const CLICK = {
  downbeat: { volume: 0.5, pitch: C4 + 36 },
  beat: { volume: 0.26, pitch: C4 + 24 },
  env: { attack: 0, decay: 0.02, sustain: 0, release: 0.01 },
  seconds: 0.03,
} as const;

/**
 * Plays a game's sounds the way the SOUND tab does: a sheet or a music from a head that follows
 * the music, an instrument auditioned, a key held, the metronome. It owns its audio backend and
 * is told nothing about the editor: what plays is the sheet or the song it is handed, out of the
 * game it hears.
 */
export class SoundPlayer {
  readonly playing = signal<SoundSource | null>(null);
  /** The music in bars, a sheet in steps, null for a sheet stopped back to its start. */
  readonly heads = {
    timeline: signal<number>(0),
    patterns: signal<number | null>(null),
    sfx: signal<number | null>(null),
  };
  readonly voices = signal<boolean[]>(Array.from({ length: VOICES }, () => false));
  readonly peaks = (): Float32Array => this.engine.peaks();

  private readonly backend: AudioBackend;
  /** Null while the metronome is off. */
  private readonly metronome: () => Metronome | null;
  private readonly engines = new Map<Game, SoundEngine>();
  private engine: SoundEngine;
  private sheet: NoteSheet | null = null;
  private raf = 0;
  private lastBeat = -1;
  private counting = 0;
  private countingFor: SoundSource | null = null;
  private songSent: string | null = null;
  private hold = 0;

  constructor(
    game: Game,
    options: { backend?: AudioBackend; metronome?: () => Metronome | null } = {},
  ) {
    this.backend = options.backend ?? new WebAudioBackend();
    this.metronome = options.metronome ?? (() => null);
    this.engine = this.engineOf(game);
  }

  private engineOf(game: Game): SoundEngine {
    let engine = this.engines.get(game);
    if (!engine) {
      engine = new SoundEngine(this.backend, game);
      this.engines.set(game, engine);
    }
    return engine;
  }

  private async ready(): Promise<void> {
    await this.engine.unlock();
    this.engine.monitor(true);
  }

  private click(tick: number, metronome: Metronome): void {
    const accent = metronome.accent && tick % (BEATS_PER_BAR * metronome.division) === 0;
    const click = accent ? CLICK.downbeat : CLICK.beat;
    this.engine.preview(
      {
        ...defaultInstrument('__metronome__', 'metronome'),
        osc: 'square',
        volume: (click.volume * metronome.volume) / 100,
        env: CLICK.env,
      },
      click.pitch,
      CLICK.seconds,
    );
  }

  private async countIn(source: SoundSource, bpm: number): Promise<boolean> {
    const metronome = this.metronome();
    if (!metronome?.countIn) {
      return true;
    }
    const token = ++this.counting;
    this.countingFor = source;
    const ticks = BEATS_PER_BAR * metronome.division;
    const gap = (60 / bpm / metronome.division) * 1000;
    for (let i = 0; i < ticks; i++) {
      if (token !== this.counting) {
        return false;
      }
      this.click(i, metronome);
      await new Promise((resolve) => setTimeout(resolve, gap));
    }
    if (token !== this.counting) {
      return false;
    }
    this.countingFor = null;
    return true;
  }

  private halt(): void {
    this.counting++;
    this.countingFor = null;
    this.engine.stopMusic(0);
    this.playing.set(null);
    cancelAnimationFrame(this.raf);
  }

  private clickOnBeat(beat: number): void {
    const metronome = this.metronome();
    if (!metronome) {
      return;
    }
    const tick = Math.floor(beat * metronome.division + 1e-6);
    if (tick === this.lastBeat) {
      return;
    }
    this.lastBeat = tick;
    this.click(tick, metronome);
  }

  private tick(): void {
    cancelAnimationFrame(this.raf);
    this.lastBeat = -1;
    let begun = false;
    const loop = (): void => {
      const beat = this.engine.musicBeat();
      const source = this.playing();
      const voices = this.voices();
      if (voices.some((on, i) => on !== this.engine.isPlaying(i))) {
        this.voices.set(voices.map((_, i) => this.engine.isPlaying(i)));
      }
      if (beat !== null && source) {
        begun = true;
        if (source === 'timeline') {
          this.heads.timeline.set(beat / BEATS_PER_BAR);
        } else if (this.sheet) {
          this.heads[source].set(beat * this.sheet.stepsPerBeat);
        }
        this.clickOnBeat(beat);
      } else if (begun && source) {
        this.playing.set(null);
        if (source !== 'timeline') {
          this.heads[source].set(null);
        }
        return;
      }
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  /**
   * Plays out of `game` from now on. What plays, or is being counted in, stops: it was worked
   * out from what was heard when it started.
   */
  hear(game: Game): void {
    if (this.playing() || this.countingFor) {
      this.halt();
    }
    this.engine = this.engineOf(game);
  }

  async playSheet(
    source: Exclude<SoundSource, 'timeline'>,
    sheet: NoteSheet,
    loop: boolean,
  ): Promise<void> {
    await this.ready();
    const head = this.heads[source]() ?? 0;
    this.halt();
    if (!(await this.countIn(source, sheet.bpm))) {
      return;
    }
    this.sheet = sheet;
    this.engine.previewPattern(sheet, loop, head < sheet.steps ? head : 0);
    this.playing.set(source);
    this.tick();
  }

  async playSong(
    song: Song,
    loop: boolean,
    end: number,
    silenced: readonly number[],
  ): Promise<void> {
    if (!song.blocks.length) {
      return;
    }
    await this.ready();
    const head = this.heads.timeline();
    this.halt();
    if (!(await this.countIn('timeline', song.bpm))) {
      return;
    }
    this.sheet = null;
    this.songSent = JSON.stringify([song, silenced]);
    this.engine.previewSong(song, loop, head < end ? head : 0, silenced);
    this.playing.set('timeline');
    this.tick();
  }

  /** The sheet playing was edited: the music goes on with the new notes. */
  refreshSheet(source: Exclude<SoundSource, 'timeline'>, sheet: NoteSheet): void {
    if (this.playing() !== source) {
      return;
    }
    this.sheet = sheet;
    this.engine.updatePreview(sheet);
  }

  refreshSong(song: Song, silenced: readonly number[]): void {
    const sent = JSON.stringify([song, silenced]);
    if (this.playing() !== 'timeline' || !song.blocks.length || sent === this.songSent) {
      return;
    }
    this.songSent = sent;
    this.engine.previewSong(song, song.loop, this.heads.timeline(), silenced);
  }

  setLoop(source: SoundSource, loop: boolean): void {
    if (this.playing() === source) {
      this.engine.setLoop(loop);
    }
  }

  pause(): void {
    this.halt();
  }

  stop(source: SoundSource): void {
    if (this.playing() === source || this.countingFor === source) {
      this.halt();
    }
    if (source === 'timeline') {
      this.heads.timeline.set(0);
    } else {
      this.heads[source].set(null);
    }
  }

  /** Plays one note of an instrument that may not be saved yet. */
  preview(instrument: Instrument, pitch: number, length = 0.6): void {
    void this.ready().then(() => {
      this.engine.preview(instrument, pitch, length);
    });
  }

  /** Sounds a note until {@link releaseKey}, the way a key of the test keyboard is held. */
  holdKey(instrument: Instrument, pitch: number): void {
    const token = ++this.hold;
    void this.ready().then(() => {
      if (token === this.hold) {
        this.engine.preview(instrument, pitch, 0, HELD_CHANNEL);
      }
    });
  }

  releaseKey(): void {
    this.hold++;
    this.engine.stopNote(HELD_CHANNEL);
  }

  destroy(): void {
    this.counting++;
    this.hold++;
    cancelAnimationFrame(this.raf);
    for (const engine of this.engines.values()) {
      engine.destroy();
    }
    this.backend.destroy();
  }
}
