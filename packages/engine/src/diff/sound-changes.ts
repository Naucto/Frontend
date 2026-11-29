import type { EditableGame } from '../game/EditableGame';
import type { Instrument, Note, Pattern, Sfx, Song, SongBlock } from '../sound/model';
import { soundEntries, soundNeeds } from '../sound/uses';
import type {
  ChangeItem,
  DiffKind,
  SoundBlockChange,
  SoundChange,
  SoundFieldChange,
  SoundNoteChange,
  SoundPart,
} from './changes';

/** The changes made inside one entry of the sound library. */
export type SoundEdit = SoundFieldChange | SoundNoteChange | SoundBlockChange;

export const isSoundEdit = (item: ChangeItem): item is SoundEdit =>
  item.type === 'sound-field' || item.type === 'sound-note' || item.type === 'sound-block';

/** What of each part is decided by itself, by its path in the entry; notes and blocks come apart. */
const FIELDS: Record<SoundPart, readonly string[]> = {
  instruments: [
    'name',
    'colour',
    'osc',
    'duty',
    'detune',
    'glide',
    'sampleId',
    'sampleRoot',
    'env.attack',
    'env.decay',
    'env.sustain',
    'env.release',
    'vibrato.depth',
    'vibrato.rate',
    'vibrato.delay',
    'arp.rate',
    'filter.type',
    'filter.cutoff',
    'filter.resonance',
    'filter.envAmount',
    'volume',
    'pan',
  ],
  patterns: ['name', 'slot', 'colour', 'bpm', 'stepsPerBeat', 'steps'],
  sfx: ['name', 'bpm', 'stepsPerBeat', 'steps'],
  songs: ['name', 'bpm', 'tracks', 'sfxVoices', 'loop', 'loopStart', 'loopEnd'],
  samples: [],
};

const readField = (entry: unknown, path: string): unknown =>
  path
    .split('.')
    .reduce<unknown>((held, key) => (held as Record<string, unknown> | undefined)?.[key], entry);

function writeField<T>(entry: T, path: string, value: unknown): T {
  const [key = '', ...rest] = path.split('.');
  const held = (entry as Record<string, unknown>)[key];
  const next = rest.length ? writeField(held ?? {}, rest.join('.'), value) : value;
  const out = { ...(entry as Record<string, unknown>), [key]: next };
  return Object.fromEntries(Object.entries(out).filter(([, held]) => held !== undefined)) as T;
}

/** Two values that sound and read the same: a number is not told apart past a millionth. */
const same = (a: unknown, b: unknown): boolean =>
  typeof a === 'number' && typeof b === 'number'
    ? Math.abs(a - b) < 1e-6
    : JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const kindOf = (had: boolean, has: boolean): DiffKind => {
  if (!had) {
    return 'NEW';
  }
  return has ? 'EDIT' : 'DELETED';
};

const nameOf = (entry: unknown, fallback: string): string => {
  const name = (entry as { name?: unknown } | null)?.name;
  return typeof name === 'string' && name ? name : fallback;
};

// ---- notes and blocks -----------------------------------------------------------

const noteAt = (note: Note): string =>
  `${note.instrument}:${String(note.step)}:${String(note.pitch)}`;
const sameNote = (a: Note, b: Note): boolean =>
  a.instrument === b.instrument &&
  a.step === b.step &&
  a.pitch === b.pitch &&
  same(a.length, b.length) &&
  same(a.volume, b.volume);

/** Takes the first of `list` that `match` accepts out of it. */
function takeOut<T>(list: T[], match: (each: T) => boolean): T | null {
  const at = list.findIndex(match);
  return at < 0 ? null : (list.splice(at, 1)[0] ?? null);
}

/** Pairs what was with what is, each pass looser than the one before it. */
function pairUp<T>(
  was: readonly T[],
  is: readonly T[],
  passes: readonly ((a: T, b: T) => boolean)[],
): [T | null, T | null][] {
  const left = [...was];
  let waiting = [...is];
  const out: [T | null, T | null][] = [];
  for (const match of passes) {
    const rest: T[] = [];
    for (const each of waiting) {
      const held = takeOut(left, (other) => match(other, each));
      if (held) {
        out.push([held, each]);
      } else {
        rest.push(each);
      }
    }
    waiting = rest;
  }
  return [
    ...out,
    ...left.map((each): [T, null] => [each, null]),
    ...waiting.map((each): [null, T] => [null, each]),
  ];
}

/** A note is the one played at the same place, or else by the same instrument on the same step. */
const NOTE_PASSES = [
  sameNote,
  (a: Note, b: Note): boolean => noteAt(a) === noteAt(b),
  (a: Note, b: Note): boolean => a.instrument === b.instrument && a.step === b.step,
];

const sameBlock = (a: SongBlock, b: SongBlock): boolean =>
  a.pattern === b.pattern && a.start === b.start && a.repeat === b.repeat && a.track === b.track;
/** A block is the one laid at the same place; its id says nothing, a tool numbers them anew. */
const BLOCK_PASSES = [
  sameBlock,
  (a: SongBlock, b: SongBlock): boolean => a.start === b.start && a.track === b.track,
];

/** A key no other of `taken` has. */
function freeKey(taken: Set<string>, wanted: string): string {
  let key = wanted;
  for (let count = 2; taken.has(key); count += 1) {
    key = `${wanted}~${String(count)}`;
  }
  taken.add(key);
  return key;
}

// ---- the changes ------------------------------------------------------------------

function editsOf(part: SoundPart, id: string, was: unknown, is: unknown): SoundEdit[] {
  const container = `sound:${part}:${id}`;
  const base = { editor: 'sound' as const, container, part, id, name: nameOf(is, id) };
  const fields: SoundFieldChange[] = FIELDS[part].flatMap((field) => {
    const before = readField(was, field);
    const after = readField(is, field);
    return same(before, after)
      ? []
      : [
          {
            ...base,
            key: `${container}#${field}`,
            kind: 'EDIT' as const,
            type: 'sound-field' as const,
            field,
            before,
            after,
          },
        ];
  });
  const fieldOf = (name: string): SoundFieldChange | undefined =>
    fields.find((change) => change.field === name);
  const tie = (change: SoundEdit, size: SoundFieldChange): void => {
    change.deps = { onAccept: [size.key], onReject: [] };
    size.deps ??= { onAccept: [], onReject: [] };
    size.deps.onReject.push(change.key);
  };
  const taken = new Set<string>();
  if (part === 'patterns' || part === 'sfx') {
    const notes = pairUp((was as Pattern).notes, (is as Pattern).notes, NOTE_PASSES).flatMap(
      ([before, after]): SoundNoteChange[] => {
        const held = before ?? after;
        if (!held || (before && after && sameNote(before, after))) {
          return [];
        }
        return [
          {
            ...base,
            key: freeKey(taken, `${container}#n:${noteAt(held)}`),
            group: `${container}#n:${held.instrument}`,
            kind: kindOf(!!before, !!after),
            type: 'sound-note',
            before,
            after,
          },
        ];
      },
    );
    // A longer sheet is the room the notes past its old end stand in.
    const steps = fieldOf('steps');
    if (steps && typeof steps.before === 'number') {
      for (const note of notes) {
        if (note.after && note.after.step + note.after.length > steps.before) {
          tie(note, steps);
        }
      }
    }
    return [...fields, ...notes];
  }
  if (part === 'songs') {
    const blocks = pairUp((was as Song).blocks, (is as Song).blocks, BLOCK_PASSES).flatMap(
      ([before, after]): SoundBlockChange[] => {
        const held = before ?? after;
        if (!held || (before && after && sameBlock(before, after))) {
          return [];
        }
        return [
          {
            ...base,
            key: freeKey(
              taken,
              `${container}#b:${String(held.track)}:${String(held.start)}${before ? '' : ':new'}`,
            ),
            kind: kindOf(!!before, !!after),
            type: 'sound-block',
            before,
            after,
          },
        ];
      },
    );
    const tracks = fieldOf('tracks');
    if (tracks) {
      for (const block of blocks) {
        if (block.after && block.after.track >= (was as Song).tracks.length) {
          tie(block, tracks);
        }
      }
    }
    return [...fields, ...blocks];
  }
  return fields;
}

/** What a change of the sound library names, as `part:id`. */
export function soundChangeNeeds(item: ChangeItem): string[] {
  switch (item.type) {
    case 'sound':
      return item.after === null ? [] : soundNeeds(item.part, item.after);
    case 'sound-note':
      return item.after ? [`instruments:${item.after.instrument}`] : [];
    case 'sound-block':
      return item.after ? [`patterns:${item.after.pattern}`] : [];
    case 'sound-field':
      return item.field === 'sampleId' && typeof item.after === 'string'
        ? [`samples:${item.after}`]
        : [];
    default:
      return [];
  }
}

export function soundChanges(before: EditableGame, after: EditableGame): ChangeItem[] {
  const olds = soundEntries(before);
  const news = soundEntries(after);
  const out: (SoundChange | SoundEdit)[] = [];
  for (const part of Object.keys(news) as SoundPart[]) {
    const old = olds[part];
    const now = news[part];
    for (const id of new Set([...now.keys(), ...old.keys()])) {
      const was = old.get(id) ?? null;
      const is = now.get(id) ?? null;
      if (was !== null && is !== null && part !== 'samples') {
        out.push(...editsOf(part, id, was, is));
      } else if (was !== is) {
        out.push({
          key: `sound:${part}:${id}`,
          editor: 'sound',
          kind: kindOf(was !== null, is !== null),
          container: `sound:${part}:${id}`,
          type: 'sound',
          part,
          id,
          name: nameOf(is ?? was, id),
          before: was,
          after: is,
        });
      }
    }
  }
  // Something that plays a new entry needs it: keeping the user keeps the entry, and refusing the
  // entry refuses every user of it.
  const fresh = new Map(
    out
      .filter((change) => change.type === 'sound' && change.kind === 'NEW')
      .map((change) => [`${change.part}:${change.id}`, change]),
  );
  for (const change of out) {
    for (const needed of soundChangeNeeds(change)) {
      const dep = fresh.get(needed);
      if (dep && dep !== change) {
        change.deps ??= { onAccept: [], onReject: [] };
        change.deps.onAccept.push(dep.key);
        dep.deps ??= { onAccept: [], onReject: [] };
        dep.deps.onReject.push(change.key);
      }
    }
  }
  return out;
}

// ---- putting them in ----------------------------------------------------------------

function edited(entry: unknown, edits: readonly SoundEdit[]): unknown {
  let out = entry;
  for (const edit of edits) {
    if (edit.type === 'sound-field') {
      out = writeField(out, edit.field, edit.after);
    } else if (edit.type === 'sound-note') {
      const notes = [...(out as Pattern).notes];
      const { before, after } = edit;
      if (before && !takeOut(notes, (note) => sameNote(note, before))) {
        takeOut(notes, (note) => noteAt(note) === noteAt(before));
      }
      out = { ...(out as Pattern), notes: after ? [...notes, after] : notes };
    } else {
      const blocks = [...(out as Song).blocks];
      const { before, after } = edit;
      const held = before
        ? (takeOut(blocks, (block) => sameBlock(block, before)) ??
          takeOut(blocks, (block) => block.start === before.start && block.track === before.track))
        : null;
      if (after) {
        const ids = new Set(blocks.map((block) => block.id));
        let id = held?.id ?? after.id;
        for (let count = 1; ids.has(id); count += 1) {
          id = `${after.id}-${String(count)}`;
        }
        blocks.push({ ...after, id });
      }
      out = { ...(out as Song), blocks };
    }
  }
  return out;
}

/** Puts the edits of the sound library into `game`, each entry written once. */
export function applySoundEdits(game: EditableGame, edits: readonly SoundEdit[]): void {
  const byEntry = new Map<string, SoundEdit[]>();
  for (const edit of edits) {
    byEntry.set(edit.container, [...(byEntry.get(edit.container) ?? []), edit]);
  }
  const entries = soundEntries(game);
  for (const held of byEntry.values()) {
    const [first] = held;
    const entry = first && entries[first.part].get(first.id);
    if (!first || !entry) {
      continue;
    }
    const next = edited(entry, held);
    switch (first.part) {
      case 'instruments':
        game.setInstrument(next as Instrument);
        break;
      case 'patterns':
        game.setPattern(next as Pattern);
        break;
      case 'sfx':
        game.setSfx(Number(first.id), next as Sfx);
        break;
      case 'songs':
        game.setSong(Number(first.id), next as Song);
        break;
      case 'samples':
        break;
    }
  }
}
