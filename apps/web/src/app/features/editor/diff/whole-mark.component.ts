import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import type { DiffKind } from '@naucto/engine';

/** A sheet or a map added or removed whole, over the surface that shows it. */
@Component({
  selector: 'nc-whole-mark',
  template: `
    @if (kind() === 'NEW') {
      <span class="absolute -inset-[9px] border-3 border-dashed border-jade"></span>
    } @else {
      <span class="pixel-hatch absolute inset-0 opacity-60"></span>
    }
  `,
  host: { class: 'pointer-events-none absolute inset-0 block', 'aria-hidden': 'true' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WholeMarkComponent {
  readonly kind = input.required<DiffKind>();
}
