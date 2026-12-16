import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { LooksOnlyDirective, SegmentedComponent, type SegmentOption } from '@naucto/ui';

import { type DiffListen, DiffStore } from '../../diff/diff.store';

/** What the play buttons play while diff mode is on; nothing is kept by listening to it. */
@Component({
  selector: 'nc-listen-choice',
  imports: [TranslocoDirective, LooksOnlyDirective, SegmentedComponent],
  templateUrl: './listen-choice.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ListenChoiceComponent {
  protected readonly diff = inject(DiffStore);
  private readonly transloco = inject(TranslocoService);

  protected readonly options = computed<SegmentOption<DiffListen>[]>(() => {
    const say = (key: string): string => this.transloco.translate(`editor.diff.${key}`);
    return this.diff.mode() === 'compare'
      ? [
          { value: 'current', label: say('before') },
          { value: 'incoming', label: say('after') },
        ]
      : [
          { value: 'current', label: say('listen.current') },
          { value: 'incoming', label: say('listen.incoming') },
          { value: 'picks', label: say('listen.picks') },
        ];
  });
  protected readonly value = computed<DiffListen>(() => {
    const listen = this.diff.listen();
    return this.diff.mode() === 'compare' && listen === 'picks' ? 'incoming' : listen;
  });
}
