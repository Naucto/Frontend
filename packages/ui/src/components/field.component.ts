import {
  afterRenderEffect,
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  input,
} from '@angular/core';

import { IconComponent } from './icon.component';

/**
 * Label + control + hint/error/counter wrapper. Put the control in the default slot, with the id
 * that `for` names: the field points the control at its hint or error (`aria-describedby`) and
 * marks it refused while there is an error (`aria-invalid`), whatever kind of control it is.
 */
@Component({
  selector: 'nc-field',
  imports: [IconComponent],
  templateUrl: './field.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FieldComponent {
  readonly label = input.required<string>();
  readonly for = input<string>();
  readonly hint = input<string>();
  readonly error = input<string>();
  readonly counter = input<string>();
  /**
   * The word that says the field must be filled, shown beside the label; the kit has no locale.
   * The control still carries `required` itself, which is what a screen reader announces.
   */
  readonly required = input<string>();

  protected readonly hintId = computed(() => {
    const id = this.for();
    return id ? `${id}-hint` : null;
  });
  protected readonly errorId = computed(() => {
    const id = this.for();
    return id ? `${id}-error` : null;
  });

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  constructor() {
    afterRenderEffect(() => {
      const id = this.for();
      if (!id) {
        return;
      }
      const control = this.host.nativeElement.querySelector(`[id="${id}"]`);
      if (!control) {
        return;
      }
      const shown = this.error() ? this.errorId() : this.hint() ? this.hintId() : null;
      // Keep whatever else the control is described by; only the field's own two ids are its to set.
      const others = (control.getAttribute('aria-describedby') ?? '')
        .split(' ')
        .filter((token) => token && token !== this.hintId() && token !== this.errorId());
      const describedBy = [...others, ...(shown ? [shown] : [])].join(' ');
      if (describedBy) {
        control.setAttribute('aria-describedby', describedBy);
      } else {
        control.removeAttribute('aria-describedby');
      }
      if (this.error()) {
        control.setAttribute('aria-invalid', 'true');
      } else {
        control.removeAttribute('aria-invalid');
      }
    });
  }
}
