import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ButtonDirective,
  MarkComponent,
  OptionDirective,
  PanelColumnComponent,
  PresenceDotsComponent,
  TooltipDirective,
} from '@naucto/ui';

import { SIDE_WIDTH, type SoundSide } from './sound.store';
import { SoundDeck } from './sound-deck';
import { WaveGlyphComponent } from './wave-glyph.component';

/** The instruments, listed beside the editors that paint or tune with them. */
@Component({
  selector: 'nc-instrument-list',
  imports: [
    OptionDirective,
    TranslocoDirective,
    ButtonDirective,
    MarkComponent,
    PanelColumnComponent,
    PresenceDotsComponent,
    TooltipDirective,
    WaveGlyphComponent,
  ],
  templateUrl: './instrument-list.component.html',
  host: { class: 'contents' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InstrumentListComponent {
  readonly side = input.required<SoundSide>();

  protected readonly deck = inject(SoundDeck);
  protected readonly store = this.deck.store;
  protected readonly folded = computed(() => this.store.folded().includes(this.side()));
  protected readonly SIDE_WIDTH = SIDE_WIDTH;
}
