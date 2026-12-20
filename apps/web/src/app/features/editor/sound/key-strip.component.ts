import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  signal,
} from '@angular/core';
import { midiToNoteName } from '@naucto/engine';

import { KeyPressDirective } from '../../../shared/sound/key-press.directive';
import { isBlack, PITCH_MAX, PITCH_MIN } from '../../../shared/sound/piano-geometry';

const MIN_WHITE_W = 16;
const BLACK_SHARE = 0.62;

interface StripKey {
  pitch: number;
  name: string;
  black: boolean;
  left: number;
  octave: boolean;
}

@Component({
  selector: 'nc-key-strip',
  templateUrl: './key-strip.component.html',
  host: { class: 'block overflow-x-auto overflow-y-hidden touch-none select-none' },
  hostDirectives: [{ directive: KeyPressDirective, outputs: ['pressed', 'released'] }],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KeyStripComponent {
  readonly from = input(PITCH_MIN);
  readonly to = input(PITCH_MAX);
  readonly label = input.required<string>();

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  protected readonly press = inject(KeyPressDirective);
  protected readonly tabStop = computed(() => this.press.tabStop(this.from(), this.to()));
  private readonly boxWidth = signal(0);
  private readonly whiteCount = computed(() => {
    let count = 0;
    for (let pitch = this.from(); pitch <= this.to(); pitch++) {
      if (!isBlack(pitch)) {
        count += 1;
      }
    }
    return count;
  });
  protected readonly whiteW = computed(() =>
    Math.max(MIN_WHITE_W, this.boxWidth() / Math.max(1, this.whiteCount())),
  );
  protected readonly blackW = computed(() => Math.round(this.whiteW() * BLACK_SHARE));

  constructor() {
    const observer = new ResizeObserver((entries) => {
      this.boxWidth.set(entries[0]?.contentRect.width ?? 0);
    });
    observer.observe(this.host.nativeElement);
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
    });
  }

  protected readonly keys = computed<StripKey[]>(() => {
    const out: StripKey[] = [];
    const white = this.whiteW();
    const sharp = this.blackW();
    let whites = 0;
    for (let pitch = this.from(); pitch <= this.to(); pitch++) {
      const black = isBlack(pitch);
      out.push({
        pitch,
        name: midiToNoteName(pitch),
        black,
        left: black ? whites * white - sharp / 2 : whites * white,
        octave: pitch % 12 === 0,
      });
      if (!black) {
        whites += 1;
      }
    }
    return out;
  });

  protected readonly width = computed(() => this.whiteCount() * this.whiteW());
}
