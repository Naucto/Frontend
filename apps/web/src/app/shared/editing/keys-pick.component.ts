import {
  ChangeDetectionStrategy,
  Component,
  effect,
  ElementRef,
  inject,
  input,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { KeycapComponent } from '@naucto/ui';

import type { KeysPick } from './keys-pick';

/**
 * The frame of a choice T opens beside a canvas's keyboard cursor: its name, the choice projected
 * into it, and the keys that close it. Projected into `nc-canvas-keys` with `keysPop`.
 */
@Component({
  selector: 'nc-keys-pick',
  imports: [TranslocoDirective, KeycapComponent],
  templateUrl: './keys-pick.component.html',
  host: {
    role: 'group',
    class: 'flat-lg bevel-fill-panel bevel-edge-line-strong grid w-[288px] gap-1 p-1',
    '[attr.aria-label]': 'label()',
    '(keydown)': 'pick().onKey($event)',
    '(focusout)': 'pick().onFocusOut($event)',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KeysPickComponent {
  readonly pick = input.required<KeysPick>();
  readonly label = input.required<string>();

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    effect((onCleanup) => {
      const pick = this.pick();
      pick.attach(host);
      onCleanup(() => {
        pick.attach(null);
      });
    });
  }
}
