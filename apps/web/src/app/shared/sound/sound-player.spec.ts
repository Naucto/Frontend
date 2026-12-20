import {
  type AudioBackend,
  defaultInstrument,
  defaultPattern,
  defaultSong,
  EditableGame,
  type SynthCommand,
  type SynthEvent,
  VOICES,
} from '@naucto/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { type Metronome, SoundPlayer } from './sound-player';

/** Keeps what the player sends and lets a test speak as the worklet. */
class FakeBackend implements AudioBackend {
  readonly posted: SynthCommand[] = [];
  readonly ready = true;
  private readonly listeners = new Set<(event: SynthEvent) => void>();
  unlock(): Promise<void> {
    return Promise.resolve();
  }
  post(cmd: SynthCommand): void {
    this.posted.push(cmd);
  }
  onEvent(listener: (event: SynthEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
  destroy(): void {
    /* nothing to release */
  }
  emit(event: SynthEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
  sent<T extends SynthCommand['type']>(type: T): Extract<SynthCommand, { type: T }>[] {
    return this.posted.filter(
      (command): command is Extract<SynthCommand, { type: T }> => command.type === type,
    );
  }
}

let frames = new Map<number, FrameRequestCallback>();
let lastFrame = 0;

/** Runs the animation frames that were asked for, as the browser does once a frame. */
function frame(): void {
  const due = [...frames.values()];
  frames = new Map();
  for (const callback of due) {
    callback(0);
  }
}

function rig(metronome: Metronome | null = null): {
  player: SoundPlayer;
  backend: FakeBackend;
  game: EditableGame;
} {
  const game = new EditableGame(new Y.Doc());
  game.setInstrument(defaultInstrument('i1', 'lead'));
  const backend = new FakeBackend();
  const player = new SoundPlayer(game, { backend, metronome: () => metronome });
  return { player, backend, game };
}

/** Lets the player's unlock and what waits on it run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

const song = {
  ...defaultSong(),
  blocks: [{ id: 'b0', pattern: 'p1', start: 0, repeat: 1, track: 0 }],
};

describe('SoundPlayer', () => {
  beforeEach(() => {
    frames = new Map();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.set(++lastFrame, callback);
      return lastFrame;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      frames.delete(id);
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('plays a sheet from its head, follows the music and lets go of the head at the end', async () => {
    const { player, backend } = rig();
    player.heads.patterns.set(4);

    await player.playSheet('patterns', defaultPattern('p1', 3), false);

    expect(backend.sent('play_song').at(-1)).toMatchObject({ loop: false, from: 1 });
    expect(player.playing()).toBe('patterns');
    backend.emit({ type: 'position', beat: 2 });
    frame();
    expect(player.heads.patterns()).toBe(8);
    backend.emit({ type: 'stopped' });
    frame();
    expect(player.playing()).toBeNull();
    expect(player.heads.patterns()).toBeNull();
  });

  it('starts a sheet over when its head stands past the end', async () => {
    const { player, backend } = rig();
    player.heads.sfx.set(40);

    await player.playSheet('sfx', defaultPattern('p1', 3), true);

    expect(backend.sent('play_song').at(-1)).toMatchObject({ loop: true, from: 0 });
  });

  it('follows a music in bars and plays nothing for one without blocks', async () => {
    const { player, backend } = rig();

    await player.playSong(defaultSong(), true, 4, []);
    expect(backend.sent('play_song')).toHaveLength(0);

    await player.playSong(song, true, 4, [1]);
    expect(backend.sent('play_song').at(-1)).toMatchObject({ from: 0, silenced: [1] });
    backend.emit({ type: 'position', beat: 6 });
    frame();
    expect(player.heads.timeline()).toBe(1.5);
  });

  it('resends a music only when what it plays changed', async () => {
    const { player, backend } = rig();
    await player.playSong(song, true, 4, []);

    player.refreshSong(song, []);
    expect(backend.sent('play_song')).toHaveLength(1);
    player.refreshSong({ ...song, bpm: 90 }, []);
    expect(backend.sent('play_song')).toHaveLength(2);
  });

  it('keeps a stopped head at the start, and a paused one where it was', async () => {
    const { player, backend } = rig();
    await player.playSong(song, true, 4, []);
    backend.emit({ type: 'position', beat: 8 });
    frame();

    player.pause();
    expect(player.playing()).toBeNull();
    expect(player.heads.timeline()).toBe(2);
    player.stop('timeline');
    expect(player.heads.timeline()).toBe(0);
    expect(backend.sent('stop_music').length).toBeGreaterThan(0);
  });

  it('shows which voices sound while it plays', async () => {
    const { player, backend } = rig();
    await player.playSheet('patterns', defaultPattern('p1', 3), true);

    backend.emit({ type: 'voices', active: [true, ...Array<boolean>(VOICES - 1).fill(false)] });
    frame();

    expect(player.voices()[0]).toBe(true);
  });

  it('clicks the metronome once a beat while it plays, and never when it is off', async () => {
    const clicks = (backend: FakeBackend): number =>
      backend.sent('note_on').filter((note) => note.instrument === '__metronome__').length;
    const on = rig({ division: 1, accent: true, countIn: false, volume: 70 });
    const off = rig();

    for (const { player, backend } of [on, off]) {
      await player.playSheet('patterns', defaultPattern('p1', 3), true);
      for (const beat of [0, 0.5, 1]) {
        backend.emit({ type: 'position', beat });
        frame();
      }
    }

    expect(clicks(on.backend)).toBe(2);
    expect(clicks(off.backend)).toBe(0);
  });

  it('counts a bar in before it plays, and plays nothing when stopped during it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const { player, backend } = rig({ division: 1, accent: true, countIn: true, volume: 70 });

    const counted = player.playSheet('patterns', defaultPattern('p1', 3), true);
    await vi.advanceTimersByTimeAsync(1000);
    player.stop('patterns');
    await vi.runAllTimersAsync();
    await counted;
    expect(backend.sent('play_song')).toHaveLength(0);

    const played = player.playSheet('patterns', defaultPattern('p1', 3), true);
    await vi.runAllTimersAsync();
    await played;
    const clicks = backend.sent('note_on').filter((note) => note.instrument === '__metronome__');
    // Three of the bar stopped at a second in, then the four of the bar played.
    expect(clicks).toHaveLength(7);
    expect(backend.sent('play_song')).toHaveLength(1);
  });

  it('drops a count-in when told to hear another game during it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const { player, backend } = rig({ division: 1, accent: true, countIn: true, volume: 70 });

    const counted = player.playSheet('patterns', defaultPattern('p1', 3), true);
    await vi.advanceTimersByTimeAsync(1000);
    player.hear(new EditableGame(new Y.Doc()));
    await vi.runAllTimersAsync();
    await counted;

    expect(backend.sent('play_song')).toHaveLength(0);
    expect(player.playing()).toBeNull();
  });

  it('holds a key on a voice of its own until it is let go, and drops one let go first', async () => {
    const { player, backend } = rig();
    const lead = defaultInstrument('i1', 'lead');

    player.holdKey(lead, 60);
    player.releaseKey();
    await settle();
    expect(backend.sent('note_on')).toHaveLength(0);
    expect(backend.sent('note_off').at(-1)).toEqual({ type: 'note_off', channel: VOICES - 1 });

    player.holdKey(lead, 62);
    await settle();
    expect(backend.sent('note_on').at(-1)).toMatchObject({
      pitch: 62,
      length: 0,
      channel: VOICES - 1,
    });
  });

  it('stops what plays when told to hear another game, and plays out of that one from then on', async () => {
    const { player, backend } = rig();
    const other = new EditableGame(new Y.Doc());
    other.setInstrument(defaultInstrument('i2', 'bass'));
    await player.playSheet('patterns', defaultPattern('p1', 3), true);

    player.hear(other);
    expect(player.playing()).toBeNull();

    player.preview(defaultInstrument('tmp', 'tmp'), 60);
    await settle();
    const library = backend.sent('library').at(-1);
    expect(library?.instruments.map(([id]) => id).sort()).toEqual(['i2', 'tmp']);
  });
});
