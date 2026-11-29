import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/** A changed value in words: what it becomes, then what it was, struck. */
@Component({
  selector: 'nc-diff-value',
  template: `
    <span class="truncate text-orange-ink">{{ after() }}</span>
    <del class="truncate text-ink-3 decoration-2">{{ before() }}</del>
  `,
  host: { class: 'inline-flex min-w-0 items-center gap-0.5 font-mono text-micro' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DiffValueComponent {
  readonly before = input.required<string>();
  readonly after = input.required<string>();
}
