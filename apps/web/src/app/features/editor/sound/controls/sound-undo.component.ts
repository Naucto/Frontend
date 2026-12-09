import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonDirective, IconComponent, TooltipDirective } from '@naucto/ui';

import { SoundDeck } from '../sound-deck';

@Component({
  selector: 'nc-sound-undo',
  imports: [TranslocoDirective, ButtonDirective, IconComponent, TooltipDirective],
  templateUrl: './sound-undo.component.html',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SoundUndoComponent {
  protected readonly undo = inject(SoundDeck).undo;
}
