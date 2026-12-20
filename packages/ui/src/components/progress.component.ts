import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/**
 * How far along something is: a green fill against a ceiling, which a band of light keeps crossing
 * while the bar is on screen, dithered on the kit pixel as the glare is (`glare-sweep`). A `value`
 * of `null` is the bar of something whose amount is unknown, a block that runs across the track.
 * Where motion stays still, the band does not cross, and the unknown amount is a still dithered
 * fill.
 *
 * It is a `progressbar`, not a `meter`: a meter is a measure that stays (a size against its budget,
 * `nc-meter`), this is work going on. `valueText` says the step in words ("Uploading") where the
 * number alone would not.
 */
@Component({
  selector: 'nc-progress',
  templateUrl: './progress.component.html',
  host: {
    role: 'progressbar',
    class: 'flat-sm bevel-fill-inset relative block h-[18px] overflow-hidden',
    'aria-valuemin': '0',
    '[attr.aria-valuemax]': 'max()',
    '[attr.aria-valuenow]': 'value()',
    '[attr.aria-valuetext]': 'valueText() ?? null',
    '[attr.aria-label]': 'label()',
  },
  styleUrl: './progress.component.css',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProgressComponent {
  /** What is done, from 0 to `max`; `null` while the amount is unknown. */
  readonly value = input<number | null>(null);
  readonly max = input(100);
  readonly label = input.required<string>();
  readonly valueText = input<string>();

  /** The share of the track filled; the stylesheet rounds it down to whole kit pixels. */
  protected readonly share = computed(() =>
    Math.min(1, Math.max(0, (this.value() ?? 0) / Math.max(1, this.max()))),
  );
}
