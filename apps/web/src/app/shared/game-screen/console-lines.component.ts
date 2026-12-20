import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { LcdComponent } from '@naucto/ui';

import type { RuntimeHostService } from './runtime-host.service';

/** What a running game printed, marked by level, and whether it stopped on an error. */
@Component({
  selector: 'nc-console-lines',
  imports: [TranslocoDirective, LcdComponent],
  templateUrl: './console-lines.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ConsoleLinesComponent {
  readonly runtime = input.required<RuntimeHostService>();
}
