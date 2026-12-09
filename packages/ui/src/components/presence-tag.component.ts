import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { PERSONAL_COLOURS, type PresenceColour } from './avatar.component';

@Component({
  selector: 'nc-presence-tag',
  template: `
    <span>{{ name() }}</span>
    <ng-content />
  `,
  host: {
    class:
      'inline-flex gap-[6px] px-[6px] py-[4px] text-label leading-none tracking-button whitespace-nowrap text-on-accent uppercase',
    '[class]': 'fill()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PresenceTagComponent {
  readonly name = input.required<string>();
  readonly colour = input<PresenceColour>('sky');

  protected readonly fill = computed(() => PERSONAL_COLOURS[this.colour()].swatch);
}
