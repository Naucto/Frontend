import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';

import type { MarkName } from '../icons/glyphs';
import { KeycapComponent } from './keycap.component';
import { MarkComponent } from './mark.component';

/** A line of the panel: keys side by side are pressed together, unless `or` makes them a choice. */
export interface KeyRow {
  /** Legends as printed on the keys; `plus` and `minus` are drawn. */
  keys: readonly string[];
  label: string;
  or?: boolean;
}

export type PanelCorner = 'top-right' | 'bottom-left' | 'top-left';

export interface PanelBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where the panel goes next when the cursor covers it: round the corners, never back and forth. */
const NEXT: Record<PanelCorner, readonly PanelCorner[]> = {
  'top-right': ['bottom-left', 'top-left'],
  'bottom-left': ['top-left', 'top-right'],
  'top-left': ['top-right', 'bottom-left'],
};

const overlaps = (a: PanelBox, b: PanelBox): boolean =>
  a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * The corner of a well the key panel sits in. It stays where it is until the cursor goes under
 * it, then takes the next corner the cursor leaves free. `head` and `foot` keep the top and bottom
 * corners clear of what the well shows along its edges, such as keys or a status line.
 */
export function panelCorner(
  current: PanelCorner,
  cursor: PanelBox,
  panel: { w: number; h: number },
  well: { w: number; h: number },
  { inset = 6, head = 0, foot = 0 }: { inset?: number; head?: number; foot?: number } = {},
): PanelCorner {
  const boxOf = (corner: PanelCorner): PanelBox => ({
    x: corner === 'top-right' ? well.w - inset - panel.w : inset,
    y: corner === 'bottom-left' ? well.h - foot - inset - panel.h : head + inset,
    ...panel,
  });
  if (!overlaps(cursor, boxOf(current))) {
    return current;
  }
  return NEXT[current].find((corner) => !overlaps(cursor, boxOf(corner))) ?? current;
}

const DRAWN: Record<string, MarkName> = {
  plus: 'plus',
  minus: 'minus',
};

/**
 * The keys a canvas answers to while it is driven from the keyboard, drawn as keys with what each
 * does: the arrows first, then a line per action. It folds to the one key that shows it again.
 *
 * Its buttons never take the focus, by a click or by Tab: it describes a canvas that is driven
 * while it has the focus, and is gone once the canvas loses it. The canvas's own key folds it.
 */
@Component({
  selector: 'nc-key-panel',
  imports: [KeycapComponent, MarkComponent],
  templateUrl: './key-panel.component.html',
  host: { class: 'block w-max' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KeyPanelComponent {
  readonly rows = input.required<readonly KeyRow[]>();
  /** What the arrows do, under them. */
  readonly move = input.required<string>();
  /** The panel's accessible name; nothing shows it. */
  readonly label = input.required<string>();
  readonly shown = model(true);
  readonly toggleKey = input('K');
  readonly hideLabel = input.required<string>();
  readonly showLabel = input.required<string>();
  readonly orLabel = input('or');
  /** What a screen reader says for the arrows, which are drawn. */
  readonly arrowsLabel = input('Arrows');
  /** What a screen reader says for a drawn key of a row. */
  readonly spoken = input<Readonly<Record<string, string>>>({ plus: 'Plus', minus: 'Minus' });
  protected readonly drawn = DRAWN;

  /** A line as one phrase, since a screen reader runs the keys and their words together. */
  protected spokenRow(row: KeyRow): string {
    const keys = row.keys.map((key) => (key in DRAWN ? (this.spoken()[key] ?? key) : key));
    return `${keys.join(row.or ? ` ${this.orLabel()} ` : ' ')}, ${row.label}`;
  }
}
