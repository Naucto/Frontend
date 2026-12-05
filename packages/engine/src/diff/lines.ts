import { diffArrays } from 'diff';

/** One row of a unified diff: a line kept, a line of the old text, a line of the new, or both. */
export interface DiffRow {
  /** 1-based line number in the old text, absent when the line is new. */
  left?: { number: number; text: string };
  /** 1-based line number in the new text, absent when the line is gone. */
  right?: { number: number; text: string };
  kind: 'same' | 'changed' | 'added' | 'removed';
}

/** How long the alignment may take before the whole difference is shown as one change. */
const DIFF_TIMEOUT_MS = 1000;

/**
 * The two texts aligned line by line (jsdiff), so the lines that did not move line up and what is
 * left is what differs. A removal followed by an addition at the same place is paired into a
 * `changed` row: "this line became that line" is what a person is asked to keep or not.
 *
 * Past the timeout, every line is shown as removed then added. That shows more as changed rather
 * than less, which is the safe direction for a review.
 */
export function lineDiff(before: string, after: string): DiffRow[] {
  const a = before.split('\n');
  const b = after.split('\n');
  const parts = diffArrays(a, b, { timeout: DIFF_TIMEOUT_MS }) ?? [
    { value: a, removed: true, added: false, count: a.length },
    { value: b, removed: false, added: true, count: b.length },
  ];
  const rows: DiffRow[] = [];
  let left = 0;
  let right = 0;
  let gone: string[] = [];
  const flush = (): void => {
    for (const text of gone) {
      rows.push({ left: { number: (left += 1), text }, kind: 'removed' });
    }
    gone = [];
  };
  for (const part of parts) {
    if (part.removed) {
      gone.push(...part.value);
      continue;
    }
    if (part.added) {
      part.value.forEach((text, i) => {
        const was = gone[i];
        rows.push(
          was === undefined
            ? { right: { number: (right += 1), text }, kind: 'added' }
            : {
                left: { number: (left += 1), text: was },
                right: { number: (right += 1), text },
                kind: 'changed',
              },
        );
      });
      gone = gone.slice(part.value.length);
      flush();
      continue;
    }
    flush();
    for (const text of part.value) {
      rows.push({
        left: { number: (left += 1), text },
        right: { number: (right += 1), text },
        kind: 'same',
      });
    }
  }
  flush();
  return rows;
}

/** A run of consecutive changed rows, which is what one accept or reject takes. */
export interface LineHunk {
  /** Index of the hunk's first row in the rows it was cut from. */
  start: number;
  /** One past its last row. */
  end: number;
}

/** The standard hunks of a diff: every run of rows that are not `same`. */
export function lineHunks(rows: readonly DiffRow[]): LineHunk[] {
  const hunks: LineHunk[] = [];
  let open: number | null = null;
  rows.forEach((row, i) => {
    if (row.kind === 'same') {
      if (open !== null) {
        hunks.push({ start: open, end: i });
        open = null;
      }
    } else {
      open ??= i;
    }
  });
  if (open !== null) {
    hunks.push({ start: open, end: rows.length });
  }
  return hunks;
}

/** A line of a merged text: the side it is taken from, and its 1-based number there. */
export interface MergedRow {
  side: 'left' | 'right';
  number: number;
  text: string;
}

/**
 * The lines the rows give when the hunks in `taken` are taken from the new side and every other
 * one is left as the old side had it.
 */
export function mergedRows(
  rows: readonly DiffRow[],
  hunks: readonly LineHunk[],
  taken: ReadonlySet<number>,
): MergedRow[] {
  const takenRows = new Set<number>();
  hunks.forEach((hunk, index) => {
    if (taken.has(index)) {
      for (let i = hunk.start; i < hunk.end; i += 1) {
        takenRows.add(i);
      }
    }
  });
  return rows.flatMap((row, i): MergedRow[] => {
    const side = takenRows.has(i) ? 'right' : 'left';
    const line = row[side];
    return line ? [{ side, ...line }] : [];
  });
}

/** The text of `mergedRows`. */
export const mergeLines = (
  rows: readonly DiffRow[],
  hunks: readonly LineHunk[],
  taken: ReadonlySet<number>,
): string =>
  mergedRows(rows, hunks, taken)
    .map((row) => row.text)
    .join('\n');

/** A piece of a changed line: kept, gone from the old one, or new in the new one. */
export interface WordPart {
  text: string;
  kind: 'same' | 'removed' | 'added';
}

/**
 * The word diff of one changed line, on tokens that are a word, a run of spaces or one other
 * character, so `x = 1` → `x = 2` marks the `1` and the `2` and nothing else.
 */
export function wordDiff(before: string, after: string): WordPart[] {
  const split = (text: string): string[] => text.match(/\w+|\s+|[^\w\s]/g) ?? [];
  const parts = diffArrays(split(before), split(after));
  return parts.map((part) => ({
    text: part.value.join(''),
    kind: part.removed ? 'removed' : part.added ? 'added' : 'same',
  }));
}
