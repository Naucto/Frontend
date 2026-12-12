import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * How many changes wait in a tab, a window or an entry: a number on sky, its corners cut a kit
 * pixel deep as `nc-change-chip`'s are. Placed by whoever holds it; it draws nothing for zero.
 */
@Component({
  selector: 'nc-count-badge',
  template: '{{ count() }}',
  host: {
    class:
      'pixel-cut inline-flex h-[15px] min-w-[18px] shrink-0 items-center justify-center bg-sky px-[3px] font-mono text-micro text-on-accent',
    '[hidden]': '!count()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class CountBadgeComponent {
  readonly count = input.required<number>();
}
