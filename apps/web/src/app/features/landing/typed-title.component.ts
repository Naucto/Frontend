import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { ScrambleDirective } from '@naucto/ui';

import { RevealDirective } from './reveal.directive';

/**
 * A title of the landing that types itself once its section arrives, its `accent` in gold, on a
 * line of its own with `breakBefore`. Screen readers get it once, whole, from a copy of its own;
 * what types is hidden from them. An invisible copy lays the words out before they type, so
 * nothing below moves while they do.
 */
@Component({
  selector: 'nc-typed-title',
  imports: [ScrambleDirective],
  templateUrl: './typed-title.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TypedTitleComponent {
  readonly text = input.required<string>();
  readonly accent = input('');
  readonly after = input('');
  readonly breakBefore = input(false, { transform: booleanAttribute });

  protected readonly section = inject(RevealDirective);
  protected readonly whole = computed(() =>
    [this.text(), this.accent(), this.after()].filter(Boolean).join(' '),
  );
  /** Each run with the space before it, so the typed copy keeps the words apart as it types. */
  protected readonly parts = computed(() =>
    [
      { text: this.text(), look: '' },
      {
        text: this.breakBefore() ? this.accent() : ` ${this.accent()}`,
        look: this.breakBefore() ? 'block text-gold-ink' : 'text-gold-ink',
      },
      { text: ` ${this.after()}`, look: '' },
    ].filter((part) => part.text.trim()),
  );
}
