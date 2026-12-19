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
import { KeyPanelComponent, type PanelBox, type PanelCorner, panelCorner } from '@naucto/ui';

import { EditorPrefsStore } from '../../../core/prefs/editor-prefs.store';

const CORNER_CLASS: Record<PanelCorner, string> = {
  'top-right': 'top-1.5 right-1.5',
  // Its bottom is the caller's number: over what runs along the well's foot, not on it.
  'bottom-left': 'left-1.5',
  'top-left': 'top-1.5 left-1.5',
};

/**
 * What a canvas shows while the keyboard drives it, laid over its well: the frame the focus draws,
 * the panel of its keys in a corner the cursor leaves free, and the words read out after a move.
 * Whether the panel is open is the editor's preference, the same for every canvas.
 */
@Component({
  selector: 'nc-canvas-keys',
  imports: [TranslocoDirective, KeyPanelComponent],
  templateUrl: './canvas-keys.component.html',
  host: { class: 'pointer-events-none absolute inset-0 border-3 border-active-ink' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CanvasKeysComponent {
  /** What Space and Shift do: draw on a canvas of pixels or tiles, or write notes on a roll. */
  readonly kind = input<'drawing' | 'notes'>('drawing');
  /** What Shift with an arrow does on a canvas drawn on, when it is not a jump to the next tile. */
  readonly jumpLabel = input('');
  /** The keyboard cursor's box in the well. */
  readonly cursor = input<PanelBox | null>(null);
  /** What the cursor is over, read out after each move. */
  readonly spoken = input('');
  /** How much of the well's foot the bottom corner keeps clear, for a status line along it. */
  readonly foot = input(30);
  protected readonly prefs = inject(EditorPrefsStore);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly panel = viewChild<unknown, ElementRef<HTMLElement>>('panel', {
    read: ElementRef,
  });
  private readonly corner = signal<PanelCorner>('top-right');
  protected readonly cornerClass = computed(() => CORNER_CLASS[this.corner()]);
  protected readonly bottomOffset = computed(() =>
    this.corner() === 'bottom-left' ? this.foot() + 6 : null,
  );

  constructor() {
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
            { foot: this.foot() },
          ),
        );
      });
    });
  }
}
