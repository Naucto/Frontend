import type { Instrument, Pattern, Sfx, Song, SongBlock } from '../sound/model';
import { noteNameToMidi } from '../sound/model';
import { INSTRUMENT_PRESETS, type InstrumentPreset } from '../sound/presets';
import { decodeInstrument, decodePattern, decodeSfx, decodeSong } from '../sound/storage';
import type { EditableGame } from './EditableGame';
import { SPRITE_SIZE } from './keys';

/** A note as a page writes it: the pitch a name ("C4") or a MIDI number, the volume 1 when left out. */
interface TutorialNote {
  step: number;
  pitch: string | number;
  length: number;
  instrument: string;
  volume?: number;
}

type WithTutorialNotes<T> = Partial<Omit<T, 'notes'>> & { notes?: readonly TutorialNote[] };

/**
 * A game's sound library in the form the game stores it, so the engine's own reader fills what an
 * entry leaves out and drops what it cannot read. Besides, an instrument may start from a preset,
 * by name, and a note may name its pitch. Sound effects and musics are keyed by slot.
 */
interface TutorialSound {
  instruments?: readonly ({
    [Key in keyof Instrument]?: Instrument[Key] extends object
      ? Partial<Instrument[Key]>
      : Instrument[Key];
  } & { id: string; preset?: string })[];
  patterns?: readonly (WithTutorialNotes<Pattern> & { id: string })[];
  sfx?: Record<string, WithTutorialNotes<Sfx>>;
  songs?: Record<
    string,
    Partial<Omit<Song, 'blocks'>> & {
      blocks: readonly (Partial<SongBlock> & Pick<SongBlock, 'id' | 'pattern' | 'start'>)[];
    }
  >;
}

/**
 * What a tutorial's game holds besides its code, written the way a person would say it.
 *
 * A tutorial page carries its whole game so that "copy to new game" gives a game that plays, and
 * so that the pictures the page shows are taken from the same thing the reader gets. Sprites are
 * rows of hex palette indices with `.` for transparent, one entry per sprite number; flags are the
 * bits set on a sprite, as a number; the map is spans of one tile along a row.
 */
export interface TutorialAssets {
  sprites?: Record<string, readonly string[]>;
  flags?: Record<string, number>;
  map?: readonly { row: number; from: number; to: number; tile: number }[];
  sound?: TutorialSound;
}

function withPitches<T extends { notes?: readonly TutorialNote[] }>(sheet: T): T {
  return {
    ...sheet,
    notes: sheet.notes?.map((note) => {
      if (typeof note.pitch === 'number') {
        return note;
      }
      const pitch = noteNameToMidi(note.pitch);
      if (pitch === null) {
        throw new Error(`not a note: ${note.pitch}`);
      }
      return { ...note, pitch };
    }),
  };
}

/**
 * Writes the assets into the game's first sheet and first map, and the sound into its library,
 * over whatever was there.
 *
 * Throws on a preset or a note name it cannot read: that is a typo in a file the site ships, and
 * an instrument or a note quietly left out would make the game sound wrong rather than fail where
 * the page is checked.
 */
export function applyTutorialAssets(game: EditableGame, assets: TutorialAssets): void {
  const sheet = game.sheets[0];
  const map = game.maps[0];
  for (const [index, rows] of Object.entries(assets.sprites ?? {})) {
    const { x: ox, y: oy } = game.spriteOrigin(Number(index));
    for (let y = 0; y < SPRITE_SIZE; y++) {
      const row = rows[y] ?? '';
      for (let x = 0; x < SPRITE_SIZE; x++) {
        const ch = row[x] ?? '.';
        sheet?.setPixel(ox + x, oy + y, ch === '.' ? 0 : Number.parseInt(ch, 16));
      }
    }
  }
  for (const [index, value] of Object.entries(assets.flags ?? {})) {
    sheet?.setFlag(Number(index), value);
  }
  for (const span of assets.map ?? []) {
    for (let x = span.from; x <= span.to; x++) {
      map?.setTile(x, span.row, span.tile);
    }
  }
  const sound = assets.sound ?? {};
  for (const { preset, ...entry } of sound.instruments ?? []) {
    let settings: Partial<InstrumentPreset> = {};
    if (preset !== undefined) {
      const found = INSTRUMENT_PRESETS.find((candidate) => candidate.name === preset);
      if (!found) {
        throw new Error(`no instrument preset named ${preset}`);
      }
      settings = found.settings;
    }
    // A group the entry sets in part keeps the preset's other fields.
    const instrument = decodeInstrument({
      ...settings,
      ...entry,
      env: { ...settings.env, ...entry.env },
      vibrato: { ...settings.vibrato, ...entry.vibrato },
      arp: { ...settings.arp, ...entry.arp },
      filter: { ...settings.filter, ...entry.filter },
    });
    if (instrument) {
      game.setInstrument(instrument);
    }
  }
  for (const entry of sound.patterns ?? []) {
    const pattern = decodePattern(withPitches(entry));
    if (pattern) {
      game.setPattern(pattern);
    }
  }
  for (const [slot, entry] of Object.entries(sound.sfx ?? {})) {
    const sfx = decodeSfx(withPitches(entry));
    if (sfx) {
      game.setSfx(Number(slot), sfx);
    }
  }
  for (const [slot, entry] of Object.entries(sound.songs ?? {})) {
    const song = decodeSong(entry);
    if (song) {
      game.setSong(Number(slot), song);
    }
  }
}
