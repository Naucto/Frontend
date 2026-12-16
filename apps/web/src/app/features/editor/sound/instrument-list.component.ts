import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ButtonDirective,
  ChangeChipComponent,
  MarkComponent,
  OptionDirective,
  PanelColumnComponent,
  PresenceDotsComponent,
  TooltipDirective,
} from '@naucto/ui';

import { DiffStore } from '../diff/diff.store';
import { SIDE_WIDTH, type SoundSide } from './sound.store';
import { SoundDeck } from './sound-deck';
import { WaveGlyphComponent } from './wave-glyph.component';

/** The instruments, listed beside the editors that paint or tune with them. */
@Component({
  selector: 'nc-instrument-list',
  imports: [
    ChangeChipComponent,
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
  protected readonly diff = inject(DiffStore);

  protected rowClass(id: string): string {
    switch (this.diff.soundWhole('instruments', id) && this.diff.soundKind('instruments', id)) {
      case 'NEW':
        return 'border-transparent bg-jade-wash';
      case 'DELETED':
        return 'border-hot bg-hot-wash';
      default:
        return 'border-transparent';
    }
  }

  protected nameClass(id: string): string {
    if (this.diff.isGone(this.diff.soundWhole('instruments', id))) {
      return 'text-ink line-through opacity-50';
    }
    return this.diff.soundKind('instruments', id) === 'DELETED'
      ? 'text-hot-ink line-through'
      : 'text-ink';
  }
}
