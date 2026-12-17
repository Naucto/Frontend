import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { midiToNoteName } from '@naucto/engine';

import { KeyPressDirective } from './key-press.directive';
import { isBlack, PITCH_MAX, PITCH_MIN, ROW_H, RULER_H } from './piano-geometry';

/** Measured off the artboard; the white bed shows to its right. */
const BLACK_KEY_W = 34;

interface Key {
  pitch: number;
  name: string;
  black: boolean;
  /** A C, which the keyboard marks with a brighter key rather than with a label of its own. */
  c: boolean;
  top: number;
  height: number;
}

const ROWS = PITCH_MAX - PITCH_MIN + 1;
const LOWER_WHITES = [0, 2, 4];
const UPPER_WHITES = [5, 7, 9, 11];

function whiteSpan(degree: number): { from: number; rows: number } {
  const lower = LOWER_WHITES.indexOf(degree);
  if (lower >= 0) {
    return { from: (lower * 5) / 3, rows: 5 / 3 };
  }
  return { from: 5 + (UPPER_WHITES.indexOf(degree) * 7) / 4, rows: 7 / 4 };
}

/**
 * The keyboard beside the roll: a white bed with the black keys laid over it.
 *
 * In the document rather than drawn, for two things a drawing cannot do — hold still while what is
 * beside it scrolls, without being repainted to keep up, and answer a pointer.
 */
@Component({
  selector: 'nc-piano-keys',
  templateUrl: './piano-keys.component.html',
  host: {
    class: 'sticky left-0 z-10 flex shrink-0 touch-none flex-col bg-panel',
    role: 'group',
    '[attr.aria-label]': 'label()',
  },
  hostDirectives: [{ directive: KeyPressDirective, outputs: ['pressed', 'released'] }],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PianoKeysComponent {
  readonly label = input.required<string>();
  protected readonly ROW_H = ROW_H;
  protected readonly RULER_H = RULER_H;
  protected readonly BLACK_KEY_W = BLACK_KEY_W;
  protected readonly BED_H = ROWS * ROW_H;
  protected readonly press = inject(KeyPressDirective);
  protected readonly tabStop = computed(() => this.press.tabStop(PITCH_MIN, PITCH_MAX));

  protected readonly keys = computed<Key[]>(() => {
    const out: Key[] = [];
    for (let pitch = PITCH_MIN; pitch <= PITCH_MAX; pitch++) {
      const degree = pitch % 12;
      const black = isBlack(pitch);
      const rowTop = (PITCH_MAX - pitch) * ROW_H;
      let top = rowTop;
      let height = ROW_H;
      if (!black) {
        const octaveBottom = (PITCH_MAX - (pitch - degree)) * ROW_H + ROW_H;
        const span = whiteSpan(degree);
        top = octaveBottom - (span.from + span.rows) * ROW_H;
        height = span.rows * ROW_H;
      }
      out.push({ pitch, name: midiToNoteName(pitch), black, c: degree === 0, top, height });
    }
    return out.sort((a, b) => Number(a.black) - Number(b.black));
  });
}
