import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  KeycapComponent,
  KeyPanelComponent,
  type KeyRow,
  type PanelBox,
  type PanelCorner,
  panelCorner,
} from '@naucto/ui';

import { EditorPrefsStore } from '../../../core/prefs/editor-prefs.store';

/** How far the keys of the tools reach into the well, which the top corners keep clear of. */
const TOOL_KEYS_H = 36;

// Its top and bottom are numbers: under the tools' keys and over the well's foot, not on them.
const CORNER_CLASS: Record<PanelCorner, string> = {
  'top-right': 'right-1.5',
  'bottom-left': 'left-1.5',
  'top-left': 'left-1.5',
};

/** Between the cursor and a box opened beside it, and between that box and the well's edges. */
const POP_GAP = 12;

/**
 * Where a box opened beside the keyboard cursor goes in its well: right of the cursor where it
 * fits, else left of it; level with the cursor, kept under the head and over the foot of the well.
 */
export function besideCursor(
  cursor: PanelBox,
  pop: { w: number; h: number },
  well: { w: number; h: number },
  { head = 0, foot = 0 }: { head?: number; foot?: number } = {},
): { x: number; y: number } {
  const right = cursor.x + cursor.w + POP_GAP;
  const x = right + pop.w <= well.w ? right : Math.max(0, cursor.x - POP_GAP - pop.w);
  const top = head + POP_GAP / 2;
  const bottom = well.h - foot - POP_GAP / 2 - pop.h;
  return { x, y: Math.max(top, Math.min(cursor.y, bottom)) };
}

/**
 * What a canvas shows while the keyboard drives it, laid over its well: the frame the focus draws,
 * the panel of its keys in a corner the cursor leaves free, and the words read out after a move.
 * Whether the panel is open is the editor's preference, the same for every canvas.
 */
@Component({
  selector: 'nc-canvas-keys',
  imports: [TranslocoDirective, KeyPanelComponent, KeycapComponent],
  templateUrl: './canvas-keys.component.html',
  host: { class: 'pointer-events-none absolute inset-0 border-3 border-active-ink' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasKeysComponent {
  /** What Space and Shift do: draw on a canvas of pixels or tiles, or write notes on a roll. */
  readonly kind = input<'drawing' | 'notes'>('drawing');
  /** What Shift with an arrow does on a canvas drawn on, when it is not a jump to the next tile. */
  readonly jumpLabel = input('');
  /**
   * The canvas's tool group and the key of each of its tools, in order: each key is shown under its
   * tool, along the top of the well.
   */
  readonly tools = input<{ group: HTMLElement; keys: readonly (string | undefined)[] } | null>(
    null,
  );
  /** The keyboard cursor's box in the well. */
  readonly cursor = input<PanelBox | null>(null);
  /** What the cursor is over, read out after each move. */
  readonly spoken = input('');
  /** How much of the well's foot the bottom corner keeps clear, for a status line along it. */
  readonly foot = input(30);
  /** A key that opens a choice beside the cursor, put on the panel; what it opens is projected as `[keysPop]`. */
  readonly pick = input<{ key: string; label: string } | null>(null);
  protected readonly prefs = inject(EditorPrefsStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly panel = viewChild<unknown, ElementRef<HTMLElement>>('panel', {
    read: ElementRef,
  });
  private readonly pop = viewChild<ElementRef<HTMLElement>>('pop');
  private readonly popSize = signal({ w: 0, h: 0 });
  /** Where the projected choice goes; none while there is nothing in it to measure. */
  protected readonly popAt = computed(() => {
    const cursor = this.cursor();
    const size = this.popSize();
    if (!cursor || !size.w) {
      return null;
    }
    const well = this.host.nativeElement;
    return besideCursor(
      cursor,
      size,
      { w: well.clientWidth, h: well.clientHeight },
      { head: this.head(), foot: this.foot() },
    );
  });
  private readonly corner = signal<PanelCorner>('top-right');
  /** Where each tool's key goes along the top of the well: under the middle of its button. */
  protected readonly toolKeys = signal<readonly { key: string; x: number }[]>([]);
  protected readonly cornerClass = computed(() => CORNER_CLASS[this.corner()]);
  private readonly head = computed(() => (this.toolKeys().length ? TOOL_KEYS_H : 0));
  protected readonly topOffset = computed(() =>
    this.corner() === 'bottom-left' ? null : this.head() + 6,
  );
  protected readonly bottomOffset = computed(() =>
    this.corner() === 'bottom-left' ? this.foot() + 6 : null,
  );

  /** The pick key goes after Space: what the cursor does, then what it holds. */
  protected withPick(rows: KeyRow[]): KeyRow[] {
    const pick = this.pick();
    return pick
      ? [...rows.slice(0, 2), { keys: [pick.key], label: pick.label }, ...rows.slice(2)]
      : rows;
  }

  constructor() {
    // Measured rather than laid out under the buttons: a key there would move with a pressed
    // button, and would sit under the canvas the toolbar is drawn before. The buttons change width
    // as the chosen one shows its name, so they are watched, not read once.
    effect((onCleanup) => {
      const tools = this.tools();
      if (!tools) {
        this.toolKeys.set([]);
        return;
      }
      const buttons = [...tools.group.querySelectorAll<HTMLElement>('[role="radio"]')];
      const place = (): void => {
        const left = this.host.nativeElement.getBoundingClientRect().left;
        this.toolKeys.set(
          buttons.flatMap((button, i) => {
            const key = tools.keys[i];
            const box = button.getBoundingClientRect();
            return key ? [{ key, x: box.left + box.width / 2 - left }] : [];
          }),
        );
      };
      const observer = new ResizeObserver(place);
      for (const element of [this.host.nativeElement, tools.group, ...buttons]) {
        observer.observe(element);
      }
      place();
      onCleanup(() => {
        observer.disconnect();
      });
    });
    // Measured as it comes and goes: the box is projected, and only takes a size while it is open.
    effect((onCleanup) => {
      const pop = this.pop()?.nativeElement;
      if (!pop) {
        return;
      }
      const observer = new ResizeObserver(() => {
        this.popSize.set({ w: pop.offsetWidth, h: pop.offsetHeight });
      });
      observer.observe(pop);
      onCleanup(() => {
        observer.disconnect();
      });
    });
    effect(() => {
      const cursor = this.cursor();
      const panel = this.panel()?.nativeElement;
      if (!cursor || !panel) {
        return;
      }
      untracked(() => {
        const well = this.host.nativeElement;
        this.corner.set(
          panelCorner(
            this.corner(),
            cursor,
            { w: panel.offsetWidth, h: panel.offsetHeight },
            { w: well.clientWidth, h: well.clientHeight },
            { head: this.head(), foot: this.foot() },
          ),
        );
      });
    });
  }
}
