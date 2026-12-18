import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  model,
  signal,
} from '@angular/core';

import { ChipComponent } from './chip.component';
import { closedBy } from './disabled-scope.directive';
import { WELL } from './input.directive';

/** Tags as removable chips + an inline input. Enter or comma adds; Backspace on empty removes the last. */
@Component({
  selector: 'nc-tag-input',
  imports: [ChipComponent],
  templateUrl: './tag-input.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TagInputComponent {
  readonly tags = model<string[]>([]);
  readonly max = input(10);
  readonly placeholder = input('Type a tag and press enter');
  /** The id of the text box, for an `nc-field` whose label and hint name it. */
  readonly inputId = input<string>();
  /** The short standing invitation, once the long one has been answered at least once. */
  readonly hint = input('+ tag');
  readonly disabled = input(false, { transform: booleanAttribute });
  protected readonly closed = closedBy(() => this.disabled());
  /**
   * The field keeps saying it takes another one until it cannot: the invitation shortens once a tag
   * has landed and goes only at the ceiling, where the input is disabled.
   */
  protected readonly prompt = computed(() => {
    if (this.tags().length >= this.max()) {
      return '';
    }
    return this.tags().length ? this.hint() : this.placeholder();
  });
  protected readonly draft = signal('');
  /** Disabled, the frame is the one `ncInput` draws for a well that takes nothing. */
  protected readonly well = computed(
    () =>
      `${WELL} flex min-h-[42px] flex-wrap items-center gap-0.75 px-1 py-[5px] ${
        this.closed() ? 'bevel-edge-line bevel-lo-line bevel-fill-transparent' : ''
      }`,
  );

  protected onKey(event: KeyboardEvent): void {
    if (event.key === 'Enter' || event.key === ',') {
      event.preventDefault();
      this.commit();
    } else if (event.key === 'Backspace' && this.draft() === '' && this.tags().length) {
      this.tags.update((tags) => tags.slice(0, -1));
    }
  }

  protected commit(): void {
    const value = this.draft().trim().toLowerCase();
    this.draft.set('');
    if (!value || this.tags().includes(value) || this.tags().length >= this.max()) {
      return;
    }
    this.tags.update((tags) => [...tags, value]);
  }

  protected remove(tag: string): void {
    this.tags.update((tags) => tags.filter((x) => x !== tag));
  }
}
