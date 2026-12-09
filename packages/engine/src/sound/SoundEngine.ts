import type { InstrumentPatch, PatternPatch, SongPatch, SoundPort } from '../api/ports';
import type { Game } from '../game/Game';
import {
  BEATS_PER_BAR,
  type Instrument,
  type NoteSheet,
  type Pattern,
  type Sfx,
  type Song,
  VOICES,
} from './model';
import { decodeSample } from './sample-codec';
import type { AudioBackend } from './WebAudioBackend';
import type { SynthEvent } from './worklet/protocol';

/*
 * Facade over the audio backend used by the runtime's sound API and the editor's previews; mirrors
 * the game document's sound library into the worklet whenever it changes.
 */
/** Long enough that one gesture's document events arrive as a single push, short enough to be the
 *  next bar rather than the next minute. */
const RESYNC_MS = 50;

/** Later fields over earlier ones, a group at a time, so `attack` set twice keeps the `decay`. */
const mergeInstrumentPatch = (prev: InstrumentPatch, patch: InstrumentPatch): InstrumentPatch => ({
  ...prev,
  ...patch,
  ...((prev.env ?? patch.env) ? { env: { ...prev.env, ...patch.env } } : {}),
  ...((prev.vibrato ?? patch.vibrato) ? { vibrato: { ...prev.vibrato, ...patch.vibrato } } : {}),
  ...((prev.arp ?? patch.arp) ? { arp: { ...prev.arp, ...patch.arp } } : {}),
  ...((prev.filter ?? patch.filter) ? { filter: { ...prev.filter, ...patch.filter } } : {}),
});

const patchInstrument = (instrument: Instrument, patch: InstrumentPatch): Instrument => ({
  ...instrument,
  ...patch,
  env: { ...instrument.env, ...patch.env },
  vibrato: { ...instrument.vibrato, ...patch.vibrato },
  arp: { ...instrument.arp, ...patch.arp },
  filter: { ...instrument.filter, ...patch.filter },
});

const PREVIEW_ID = '__preview';

const same = (prev: unknown, next: unknown): boolean =>
  JSON.stringify(prev) === JSON.stringify(next);

export class SoundEngine implements SoundPort {
  private position: { beat: number } | null = null;
  private readonly voices: boolean[] = Array.from({ length: VOICES }, () => false);
  private readonly unsub: (() => void)[] = [];
  private instruments = new Map<string, Instrument>();
  private patterns = new Map<string, Pattern>();
  private sfx = new Map<string, Sfx>();
  private previewSheet: Pattern | null = null;
  private songs = new Map<string, Song>();
  /** By instrument id, pattern number and song slot: what a game changed for this run. */
  private readonly instrumentOverrides = new Map<string, InstrumentPatch>();
  private readonly patternOverrides = new Map<number, PatternPatch>();
  private readonly songOverrides = new Map<string, SongPatch>();
  /** Slot of the song playing, so a loop override on it reaches the transport at once. */
  private playingSong: string | null = null;
  private librarySent = false;
  /** Whether the worklet has music to play, which is what makes a stale library worth resending. */
  private playing = false;
  private pendingSync: ReturnType<typeof setTimeout> | null = null;
  private scope: Float32Array = new Float32Array(0);
  private readonly samplesSent = new Set<string>();

  constructor(
    private readonly backend: AudioBackend,
    private readonly game: Game,
  ) {
    this.unsub.push(
      backend.onEvent((event) => {
        this.onEvent(event);
      }),
    );
    this.unsub.push(
      game.onSoundLibraryChange((part) => {
        if (part === 'samples') {
          // An edited or replaced sample has to be re-sent under the same id.
          this.samplesSent.clear();
          return;
        }
        this.librarySent = false;
        // The library is otherwise sent only when a sound starts, so an edit made while music
        // plays is resent, debounced.
        if (!this.playing || this.pendingSync !== null) {
          return;
        }
        this.pendingSync = setTimeout(() => {
          this.pendingSync = null;
          this.syncLibrary();
        }, RESYNC_MS);
      }),
    );
  }

  unlock(): Promise<void> {
    return this.backend.unlock();
  }

  /**
   * Sent apart from the library, which resyncs on every instrument edit; each id once until the
   * samples change.
   */
  private syncSamples(): void {
    this.game.getSamples().forEach((encoded, id) => {
      if (this.samplesSent.has(id)) {
        return;
      }
      this.samplesSent.add(id);
      const data = decodeSample(encoded);
      if (data.length) {
        this.backend.post({ type: 'sample', id, data });
      }
    });
  }

  private readLibrary(): void {
    this.instruments = this.game.getInstruments();
    for (const [id, patch] of this.instrumentOverrides) {
      const instrument = this.instruments.get(id);
      if (instrument) {
        this.instruments.set(id, patchInstrument(instrument, patch));
      }
    }
    this.patterns = this.game.getPatterns();
    for (const [id, pattern] of this.patterns) {
      const patch = this.patternOverrides.get(pattern.slot);
      if (patch) {
        this.patterns.set(id, { ...pattern, ...patch });
      }
    }
    if (this.previewSheet) {
      this.patterns.set(PREVIEW_ID, this.previewSheet);
    }
    this.sfx = this.game.getSfx();
    this.songs = this.game.getSongs();
    for (const [slot, patch] of this.songOverrides) {
      const song = this.songs.get(slot);
      if (song) {
        this.songs.set(slot, { ...song, ...patch });
      }
    }
  }

  private syncLibrary(): void {
    this.syncSamples();
    if (this.librarySent) {
      return;
    }
    this.readLibrary();
    this.backend.post({
      type: 'library',
      instruments: [...this.instruments],
      patterns: [...this.patterns],
      sfx: [...this.sfx],
    });
    this.librarySent = true;
  }

  /**
   * Editor preview: play an instrument that may not be saved yet.
   *
   * A `length` of zero holds the note at the instrument's sustain level until {@link stopNote},
   * which is what a keyboard key does — and that needs a `channel`, since the voice a note lands
   * on is otherwise chosen inside the worklet and never named back here.
   */
  preview(instrument: Instrument, pitch: number, length = 0.5, channel?: number): void {
    this.syncLibrary();
    const tmp = new Map(this.instruments);
    tmp.set(instrument.id, instrument);
    this.backend.post({
      type: 'library',
      instruments: [...tmp],
      patterns: [...this.patterns],
      sfx: [...this.sfx],
    });
    this.librarySent = false;
    this.backend.post({
      type: 'note_on',
      instrument: instrument.id,
      pitch,
      velocity: 1,
      length,
      channel,
    });
  }

  previewPattern(sheet: NoteSheet, loop: boolean, from = 0): void {
    this.updatePreview(sheet);
    this.playing = true;
    this.playingSong = null;
    this.backend.post({
      type: 'play_song',
      song: {
        name: '',
        bpm: sheet.bpm,
        blocks: [{ id: PREVIEW_ID, pattern: PREVIEW_ID, start: 0, repeat: 1, track: 0 }],
        tracks: [''],
        sfxVoices: 0,
        loop,
        loopStart: 0,
      },
      loop,
      fadeIn: 0,
      from: from / sheet.stepsPerBeat,
    });
  }

  updatePreview(sheet: NoteSheet): void {
    this.previewSheet = {
      bpm: sheet.bpm,
      stepsPerBeat: sheet.stepsPerBeat,
      steps: sheet.steps,
      notes: sheet.notes,
      id: PREVIEW_ID,
      slot: -1,
      name: '',
    };
    this.resend();
  }

  previewSong(song: Song, loop: boolean, fromBar = 0, silenced: readonly number[] = []): void {
    this.syncLibrary();
    this.playing = true;
    this.playingSong = null;
    this.backend.post({
      type: 'play_song',
      song,
      loop,
      fadeIn: 0,
      from: fromBar * BEATS_PER_BAR,
      silenced,
    });
  }

  /** By id first, then by the name the SOUND tab shows, which is what a game knows it by. */
  private instrumentId(instrument: string): string | undefined {
    return this.instruments.has(instrument)
      ? instrument
      : [...this.instruments.values()].find((i) => i.name === instrument)?.id;
  }

  private resend(): void {
    this.librarySent = false;
    this.syncLibrary();
  }

  // ---- SoundPort ------------------------------------------------------------

  playSfx(slot: number, channel: number | undefined, pitchOffset: number, volume: number): void {
    this.syncLibrary();
    // No range check: any slot without a SFX is silent.
    const key = String(slot);
    if (!this.sfx.has(key)) {
      return;
    }
    this.backend.post({ type: 'play_sfx', slot: key, pitchOffset, volume, channel });
  }

  playNote(
    instrument: string,
    pitch: number,
    length: number,
    volume: number,
    channel: number | undefined,
  ): boolean {
    this.syncLibrary();
    const id = this.instrumentId(instrument);
    if (!id) {
      return false;
    }
    this.backend.post({
      type: 'note_on',
      instrument: id,
      pitch,
      velocity: volume,
      length,
      channel,
    });
    return true;
  }

  stopNote(channel: number): void {
    this.backend.post({ type: 'note_off', channel });
  }

  playMusic(song: number, loop: boolean | undefined, fadeIn: number): void {
    this.syncLibrary();
    const slot = String(song);
    const songEntry = this.songs.get(slot);
    if (!songEntry) {
      return;
    }
    this.playing = true;
    this.playingSong = slot;
    this.backend.post({
      type: 'play_song',
      song: songEntry,
      loop: loop ?? this.songOverrides.get(slot)?.loop ?? true,
      fadeIn,
    });
  }

  /** Whether what is already playing loops; nothing happens when nothing is. */
  setLoop(loop: boolean): void {
    this.backend.post({ type: 'set_loop', loop });
  }

  stopMusic(fadeOut: number): void {
    this.playing = false;
    this.playingSong = null;
    this.backend.post({ type: 'stop_music', fadeOut });
  }

  stopAll(): void {
    this.playing = false;
    this.playingSong = null;
    this.backend.post({ type: 'stop_all' });
    this.position = null;
  }

  setInstrumentOverride(name: string, patch: InstrumentPatch): boolean {
    if (!this.librarySent) {
      this.readLibrary();
    }
    const id = this.instrumentId(name);
    if (!id) {
      return false;
    }
    const prev = this.instrumentOverrides.get(id) ?? {};
    const next = mergeInstrumentPatch(prev, patch);
    // A game may set the same thing every frame; the library only goes out when it changes.
    if (same(prev, next)) {
      return true;
    }
    this.instrumentOverrides.set(id, next);
    this.resend();
    return true;
  }

  setPatternOverride(slot: number, patch: PatternPatch): boolean {
    if (!this.librarySent) {
      this.readLibrary();
    }
    if (![...this.patterns.values()].some((pattern) => pattern.slot === slot)) {
      return false;
    }
    const prev = this.patternOverrides.get(slot) ?? {};
    const next = { ...prev, ...patch };
    if (same(prev, next)) {
      return true;
    }
    this.patternOverrides.set(slot, next);
    this.resend();
    return true;
  }

  setSongOverride(slot: number, patch: SongPatch): boolean {
    if (!this.librarySent) {
      this.readLibrary();
    }
    const key = String(slot);
    if (!this.songs.has(key)) {
      return false;
    }
    const prev = this.songOverrides.get(key) ?? {};
    const next = { ...prev, ...patch };
    if (same(prev, next)) {
      return true;
    }
    this.songOverrides.set(key, next);
    this.resend();
    // The transport took its own copy of the song when it started.
    if (patch.loop !== undefined && this.playingSong === key) {
      this.setLoop(patch.loop);
    }
    if (patch.bpm !== undefined && this.playingSong === key) {
      this.backend.post({ type: 'set_bpm', bpm: patch.bpm });
    }
    return true;
  }

  clearOverrides(): void {
    if (!this.instrumentOverrides.size && !this.patternOverrides.size && !this.songOverrides.size) {
      return;
    }
    this.instrumentOverrides.clear();
    this.patternOverrides.clear();
    this.songOverrides.clear();
    this.librarySent = false;
  }

  pause(): void {
    this.backend.post({ type: 'pause' });
  }

  resume(): void {
    this.backend.post({ type: 'resume' });
  }

  setVolume(master: number, music?: number, sfx?: number): void {
    this.backend.post({ type: 'mixer', master, music, sfx });
  }

  musicPosition(): { bar: number; beat: number } | null {
    if (!this.position) {
      return null;
    }
    const bar = Math.floor(this.position.beat / BEATS_PER_BAR);

    return { bar, beat: this.position.beat - bar * BEATS_PER_BAR };
  }

  musicBeat(): number | null {
    return this.position?.beat ?? null;
  }

  /** Whether {@link peaks} is being drawn; the worklet only reports a trace while it is. */
  monitor(on: boolean): void {
    this.backend.post({ type: 'monitor', on });
  }

  isPlaying(channel: number): boolean {
    return this.voices[channel] ?? false;
  }

  flush(): void {
    /* commands are posted immediately; nothing buffered */
  }

  destroy(): void {
    if (this.pendingSync !== null) {
      clearTimeout(this.pendingSync);
    }
    for (const unsubscribe of this.unsub) {
      unsubscribe();
    }
    this.stopAll();
  }

  private onEvent(event: SynthEvent): void {
    switch (event.type) {
      case 'position':
        this.position = { beat: event.beat };
        break;
      case 'stopped':
        this.position = null;
        this.playing = false;
        this.playingSong = null;
        break;
      case 'scope':
        this.scope = event.peaks;
        break;
      case 'voices':
        event.active.forEach((active, i) => {
          this.voices[i] = active;
        });
        break;
      default: {
        const unhandled: never = event;
        throw new Error(`unhandled synth event ${JSON.stringify(unhandled)}`);
      }
    }
  }

  /** Peak envelope of the last second of output, oldest first. Empty until the worklet is up. */
  peaks(): Float32Array {
    return this.scope;
  }
}
