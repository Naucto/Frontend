import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  type ChangeItem,
  type CodeFileChange,
  type CodeHunkChange,
  type Decision,
  type DiffKind,
  type DiffRow,
  wordDiff,
  type WordPart,
} from '@naucto/engine';
import { ChangeChipComponent, ChipComponent, PANEL_SWITCH_REACH } from '@naucto/ui';
import { StyleModule } from 'style-mod';

import { naucto_highlight } from '../../../shared/code/theme';
import { highlightLines, type Segment, segmentsOf } from './code-highlight';
import { DiffStore } from './diff.store';
import { HunkActionsComponent } from './hunk-actions.component';

type LineKind = 'same' | 'added' | 'removed';

/** One drawn line of the unified view. */
interface Line {
  /** Its number in the old text and in the new one; a line of one side alone has one of them. */
  left?: number | undefined;
  right?: number | undefined;
  kind: LineKind;
  /** Its text in runs drawn alike: the editor's colours, and the words a change touched. */
  segments: Segment[];
  /** The change the line belongs to, and whether it is the change's first line. */
  item: ChangeItem | null;
  first: boolean;
  decision: Decision;
}

/** The overview ruler down the right edge. */
const RULER_WIDTH = 12;

const GLYPH: Record<LineKind, string> = { same: '', added: '+', removed: '\u2212' };

/** The words a line lost or gained, on a stronger ground than the rest of its line. */
const WORDS = { removed: 'bg-hot/35', added: 'bg-jade/30' } as const;

/**
 * How much of two lines must be common for the words between them to be marked. Under it the one
 * is not the other rewritten, and words marked all along it say nothing.
 */
const ALIKE = 0.5;

/** How much of the longer of two lines is common to both, spaces aside. */
function likeness(parts: readonly WordPart[]): number {
  const count = (...kinds: WordPart['kind'][]): number =>
    parts
      .filter((part) => kinds.includes(part.kind))
      .reduce((sum, part) => sum + part.text.replace(/\s/g, '').length, 0);
  const longest = Math.max(count('same', 'removed'), count('same', 'added'));
  return longest ? count('same') / longest : 0;
}

/**
 * The CODE tab's file while diff mode is on: a unified diff, as a code host draws one. Each change
 * is two blocks, the lines as they were in hot and under them the lines as they become in jade,
 * with the words that differ marked where a line is the other rewritten. A click on a change
 * waiting for a decision accepts it; the pair on its first line rejects it or takes the decision
 * back.
 *
 * A decided change is drawn as what it decided: the new lines once accepted, the old ones once
 * rejected, with only the bar beside them still saying which.
 */
@Component({
  selector: 'nc-code-diff',
  imports: [TranslocoDirective, ChangeChipComponent, ChipComponent, HunkActionsComponent],
  templateUrl: './code-diff.component.html',
  host: { class: 'flex h-full min-h-0 flex-col' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CodeDiffComponent {
  readonly fileId = input.required<string>();
  protected readonly diff = inject(DiffStore);
  protected readonly RULER_WIDTH = RULER_WIDTH;
  /** The Help tab stands over the right edge: a line and its pair of buttons scroll clear of it. */
  protected readonly PANEL_SWITCH_REACH = PANEL_SWITCH_REACH;
  protected readonly glyph = GLYPH;
  protected readonly glyphInk: Record<LineKind, string> = {
    same: '',
    added: 'text-jade-ink',
    removed: 'text-hot-ink',
  };

  constructor() {
    // The editor mounts its highlight classes with a view; this one has none.
    const module = naucto_highlight.module;
    if (module) {
      StyleModule.mount(inject(DOCUMENT), module);
    }
  }

  protected readonly items = computed(() =>
    this.diff.itemsOf('code').filter((item) => item.container === `code:${this.fileId()}`),
  );
  /** The file as a whole, where it is new or gone on one side. */
  protected readonly conflicted = computed(() =>
    this.items().some((item) => this.diff.conflicts().has(item.key)),
  );
  protected readonly whole = computed(
    () => this.items().find((item): item is CodeFileChange => item.type === 'code-file') ?? null,
  );
  protected readonly hunks = computed(() =>
    this.items().filter((item): item is CodeHunkChange => item.type === 'code-hunk'),
  );
  protected readonly renamed = computed(
    () => this.items().find((item) => item.type === 'code-name') ?? null,
  );
  protected readonly kind = computed<DiffKind>(() => this.whole()?.kind ?? 'EDIT');

  protected readonly lines = computed<Line[]>(() => {
    const whole = this.whole();
    const decisions = this.diff.decisions();
    if (whole) {
      const decision = decisions.get(whole.key) ?? 'pending';
      const text = whole.kind === 'NEW' ? whole.after : whole.before;
      const colours = highlightLines(text);
      return text.split('\n').map((line, i) => ({
        ...(whole.kind === 'NEW' ? { right: i + 1 } : { left: i + 1 }),
        kind: whole.kind === 'NEW' ? 'added' : 'removed',
        segments: segmentsOf(line, colours[i] ?? [], 0, ''),
        item: whole,
        first: i === 0,
        decision,
      }));
    }
    const rows = this.diff.files().get(this.fileId())?.rows ?? [];
    const textOf = (side: 'left' | 'right'): string =>
      rows.flatMap((row) => (row[side] ? [row[side].text] : [])).join('\n');
    const oldColours = highlightLines(textOf('left'));
    const newColours = highlightLines(textOf('right'));
    const colourOf = (row: DiffRow, side: 'left' | 'right'): string[] => {
      const number = row[side]?.number ?? 0;
      return (side === 'left' ? oldColours : newColours)[number - 1] ?? [];
    };
    const owner = new Map<number, CodeHunkChange>();
    for (const hunk of this.hunks()) {
      for (let i = hunk.hunk.start; i < hunk.hunk.end; i += 1) {
        owner.set(i, hunk);
      }
    }
    const out: Line[] = [];
    const push = (
      row: DiffRow,
      line: Pick<Line, 'kind' | 'segments'>,
      of: Pick<Line, 'item' | 'first' | 'decision'>,
    ): void => {
      out.push({
        left: line.kind === 'added' ? undefined : row.left?.number,
        right: line.kind === 'removed' ? undefined : row.right?.number,
        ...line,
        ...of,
      });
    };
    for (let i = 0; i < rows.length;) {
      const item = owner.get(i) ?? null;
      const row = rows[i];
      if (!item) {
        if (row) {
          push(
            row,
            {
              kind: 'same',
              segments: segmentsOf(row.right?.text ?? '', colourOf(row, 'right'), 0, ''),
            },
            { item: null, first: false, decision: 'pending' },
          );
        }
        i += 1;
        continue;
      }
      const held = rows.slice(item.hunk.start, item.hunk.end);
      const decision = decisions.get(item.key) ?? 'pending';
      let first = true;
      const of = (): Pick<Line, 'item' | 'first' | 'decision'> => {
        const said = { item, first, decision };
        first = false;
        return said;
      };
      if (decision === 'pending') {
        // Two blocks: everything that goes, then everything that comes.
        for (const side of ['left', 'right'] as const) {
          for (const each of held.filter((other) => other[side])) {
            const kind = side === 'left' ? 'removed' : 'added';
            push(
              each,
              { kind, segments: this.segmentsOfSide(each, side, colourOf(each, side)) },
              of(),
            );
          }
        }
      } else {
        // Decided: the side it chose, as plain lines under the bar of its decision.
        const side = decision === 'ok' ? 'right' : 'left';
        for (const each of held.filter((other) => other[side])) {
          push(
            each,
            {
              kind: 'same',
              segments: segmentsOf(each[side]?.text ?? '', colourOf(each, side), 0, ''),
            },
            of(),
          );
        }
        if (first) {
          out.push({ kind: 'same', segments: [], ...of() });
        }
      }
      i = item.hunk.end;
    }
    return out;
  });

  /** A line of one side as the editor colours it, its own words marked where it was rewritten. */
  private segmentsOfSide(
    row: DiffRow,
    side: 'left' | 'right',
    colours: readonly string[],
  ): Segment[] {
    const text = row[side]?.text ?? '';
    const parts =
      row.kind === 'changed' ? wordDiff(row.left?.text ?? '', row.right?.text ?? '') : [];
    if (likeness(parts) < ALIKE) {
      return segmentsOf(text, colours, 0, '');
    }
    const own = side === 'left' ? 'removed' : 'added';
    const out: Segment[] = [];
    let at = 0;
    for (const part of parts) {
      if (part.kind === 'same' || part.kind === own) {
        out.push(...segmentsOf(part.text, colours, at, part.kind === own ? WORDS[own] : ''));
        at += part.text.length;
      }
    }
    return out;
  }

  /** Where each change sits down the file, as a share of its height, for the overview ruler. */
  protected readonly ticks = computed(() => {
    const lines = this.lines();
    return lines
      .map((line, i) => ({ line, top: (i / Math.max(lines.length, 1)) * 100 }))
      .filter(({ line }) => line.first && line.item)
      .map(({ line, top }) => ({ key: line.item?.key ?? '', top, decision: line.decision }));
  });

  protected readonly summary = computed(() => ({
    pending: this.items().filter((item) => !this.diff.decisions().has(item.key)).length,
    lines: this.lines().length,
  }));

  protected decide(item: ChangeItem | null, decision: Decision): void {
    if (item) {
      this.diff.currentKey.set(item.key);
      this.diff.decide([item.key], decision);
    }
  }

  /** The whole file: every change in it, or the file itself where it is new or gone. */
  protected decideFile(decision: Decision): void {
    this.diff.decide(
      this.items().map((item) => item.key),
      decision,
    );
  }

  protected fileDecision(): Decision {
    const items = this.items();
    const first = this.diff.decisionOf(items[0]?.key ?? '');
    return items.every((item) => this.diff.decisionOf(item.key) === first) ? first : 'pending';
  }

  protected rowClass(line: Line): string {
    const wash = {
      same: '',
      added: 'bg-jade-wash',
      removed: 'bg-hot-wash',
    };
    const open = line.item && line.decision === 'pending';
    return `${wash[line.kind]} ${open ? 'cursor-pointer hover:brightness-125' : ''}`;
  }

  protected barOf(line: Line): string {
    if (!line.item) {
      return 'bg-transparent';
    }
    if (line.item.key === this.diff.currentKey()) {
      return 'bg-ink';
    }
    if (line.decision === 'ok') {
      return 'bg-jade';
    }
    if (line.decision === 'no') {
      return 'bg-hot';
    }
    return line.item.kind === 'NEW'
      ? 'bg-jade'
      : line.item.kind === 'DELETED'
        ? 'bg-hot'
        : 'bg-orange';
  }
}
