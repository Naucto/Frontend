import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  type DiffKind,
  type SheetCellChange,
  type SheetFlagsChange,
  SPRITE_SIZE,
} from '@naucto/engine';
import { ChangeChipComponent, MarkComponent } from '@naucto/ui';

import { DiffStore } from './diff.store';
import { DiffChangeComponent } from './diff-change.component';
import { SpriteThumbComponent } from './sprite-thumb.component';

/** The part of the sheet a surface shows, in sheet pixels. */
export interface SheetFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface Cell {
  key: string;
  col: number;
  row: number;
  kind: DiffKind;
  pixels: SheetCellChange | null;
  flags: SheetFlagsChange | null;
  /** Whether its pixels, or its flags, are still to decide. */
  open: boolean;
  flagsOpen: boolean;
  /** Where it sits on the surface, as shares of its width and height. */
  left: number;
  top: number;
  width: number;
  height: number;
}

const FRAME: Record<DiffKind, string> = {
  NEW: 'shadow-[inset_0_0_0_3px_var(--nc-jade)]',
  EDIT: 'shadow-[inset_0_0_0_3px_var(--nc-orange)]',
  DELETED: 'shadow-[inset_0_0_0_3px_var(--nc-hot)]',
};

const EDGE: Record<DiffKind, string> = {
  NEW: 'bevel-edge-jade',
  EDIT: 'bevel-edge-orange',
  DELETED: 'bevel-edge-hot',
};

/**
 * The changes of a sheet, over a surface that shows it: each changed sprite framed in the colour
 * of its kind with its chip on the corner, a removed one hatched, and an F inside where its flags
 * change. Pointing at a sprite shows it before and after; a click pins that card with its accept
 * and reject, until a click elsewhere.
 */
@Component({
  selector: 'nc-sheet-diff-layer',
  imports: [
    TranslocoDirective,
    ChangeChipComponent,
    DiffChangeComponent,
    MarkComponent,
    SpriteThumbComponent,
  ],
  templateUrl: './sheet-diff-layer.component.html',
  host: {
    class: 'pointer-events-none absolute inset-0 z-10 block',
    '(document:pointerdown)': 'pinned.set(null)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SheetDiffLayerComponent {
  readonly sheetId = input.required<string>();
  readonly frame = input.required<SheetFrame>();
  /** Chips on the corners: the canvas has room for them, the small sheet map does not. */
  readonly chips = input(true);
  /** A sprite was pressed, for its tab to take it in hand. */
  readonly picked = output<{ col: number; row: number }>();
  protected readonly diff = inject(DiffStore);
  protected readonly frameOf = FRAME;
  protected readonly edgeOf = EDGE;
  protected readonly hovered = signal<string | null>(null);
  protected readonly pinned = signal<string | null>(null);

  protected readonly palette = computed(() => {
    this.diff.decisions();
    return this.diff.shown().palette;
  });

  protected readonly cells = computed<Cell[]>(() => {
    if (!this.diff.marks()) {
      return [];
    }
    const frame = this.frame();
    const byCell = new Map<string, Cell>();
    for (const item of this.diff.itemsOf('art')) {
      if (
        (item.type !== 'sheet-cell' && item.type !== 'sheet-flags') ||
        item.sheetId !== this.sheetId()
      ) {
        continue;
      }
      const at = `${String(item.col)},${String(item.row)}`;
      const cell = byCell.get(at) ?? {
        key: item.key,
        col: item.col,
        row: item.row,
        kind: 'EDIT' as DiffKind,
        pixels: null,
        flags: null,
        open: false,
        flagsOpen: false,
        left: ((item.col * SPRITE_SIZE - frame.x) / frame.w) * 100,
        top: ((item.row * SPRITE_SIZE - frame.y) / frame.h) * 100,
        width: (SPRITE_SIZE / frame.w) * 100,
        height: (SPRITE_SIZE / frame.h) * 100,
      };
      if (item.type === 'sheet-cell') {
        cell.pixels = item;
        cell.kind = item.kind;
        cell.key = item.key;
      } else {
        cell.flags = item;
      }
      byCell.set(at, cell);
    }
    return [...byCell.values()]
      .map((cell) => ({
        ...cell,
        open: !!cell.pixels && this.diff.isOpen(cell.pixels),
        flagsOpen: !!cell.flags && this.diff.isOpen(cell.flags),
      }))
      .filter(
        (cell) =>
          cell.left + cell.width > 0 &&
          cell.top + cell.height > 0 &&
          cell.left < 100 &&
          cell.top < 100,
      );
  });

  /** The card shown: the pinned sprite, or the one pointed at. */
  protected readonly card = computed(() => {
    const key = this.pinned() ?? this.hovered();
    // The flags of a sprite are shown and decided in the panel beside the sheet.
    return this.cells().find((cell) => cell.key === key && cell.pixels) ?? null;
  });

  constructor() {
    // Stepped to, a sprite opens its card, on the canvas alone.
    effect(() => {
      const key = this.diff.currentKey();
      untracked(() => {
        const cell = this.cells().find((each) => key !== null && this.keysOf(each).includes(key));
        this.pinned.set(this.chips() && cell ? cell.key : null);
      });
    });
  }

  protected keysOf(cell: Cell): string[] {
    return [cell.pixels?.key, cell.flags?.key].filter((key): key is string => !!key);
  }

  protected pin(cell: Cell, event: Event): void {
    event.stopPropagation();
    this.pinned.set(cell.pixels ? cell.key : null);
    this.picked.emit({ col: cell.col, row: cell.row });
    this.diff.currentKey.set(cell.key);
  }

  protected readonly empty = new Uint8Array(SPRITE_SIZE * SPRITE_SIZE);
}
