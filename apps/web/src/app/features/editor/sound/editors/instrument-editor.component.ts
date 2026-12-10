import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { SoundFieldChange } from '@naucto/engine';
import {
  ButtonDirective,
  ChangeChipComponent,
  EdgeHandleComponent,
  EmptyStateComponent,
  IconComponent,
  TooltipDirective,
} from '@naucto/ui';

import { DiffStore } from '../../diff/diff.store';
import { DiffChangeComponent } from '../../diff/diff-change.component';
import { DiffValueComponent } from '../../diff/diff-value.component';
import { SoundHelpComponent } from '../controls/sound-help.component';
import { SoundUndoComponent } from '../controls/sound-undo.component';
import { InstrumentInspectorComponent } from '../instrument-inspector.component';
import { InstrumentListComponent } from '../instrument-list.component';
import { KeyStripComponent } from '../key-strip.component';
import { OscilloscopeComponent } from '../oscilloscope.component';
import { SoundDeck } from '../sound-deck';
import { SoundPeersComponent } from '../sound-peers.component';
import { WaveGlyphComponent } from '../wave-glyph.component';

@Component({
  selector: 'nc-instrument-editor',
  imports: [
    TranslocoDirective,
    ChangeChipComponent,
    DiffChangeComponent,
    DiffValueComponent,
    ButtonDirective,
    EdgeHandleComponent,
    EmptyStateComponent,
    IconComponent,
    InstrumentInspectorComponent,
    InstrumentListComponent,
    OscilloscopeComponent,
    KeyStripComponent,
    SoundPeersComponent,
    SoundHelpComponent,
    SoundUndoComponent,
    WaveGlyphComponent,
    TooltipDirective,
  ],
  templateUrl: './instrument-editor.component.html',
  host: { class: 'relative flex h-full min-h-0' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class InstrumentEditorComponent {
  protected readonly deck = inject(SoundDeck);
  protected readonly diff = inject(DiffStore);
  protected readonly store = this.deck.store;
  protected readonly folded = computed(() => this.store.folded().includes('instruments'));

  /** The settings that changed, where the instrument is on both sides. */
  protected readonly fields = computed(() => {
    const inst = this.deck.instrument();
    return inst
      ? this.diff
          .soundItems('instruments', inst.id)
          .filter((item): item is SoundFieldChange => item.type === 'sound-field')
      : [];
  });
  /** Those the cards below have no control for. */
  protected readonly headFields = computed(() =>
    this.fields().filter((change) => change.field === 'name' || change.field === 'colour'),
  );
  protected readonly sampleChange = computed(() => {
    const sample = this.deck.instrument()?.sampleId;
    return sample === undefined ? undefined : this.diff.soundWhole('samples', sample);
  });
  /** Its settings, and the sample it plays. */
  protected readonly allChanges = computed(() => {
    const sample = this.sampleChange();
    return sample ? [...this.fields(), sample] : this.fields();
  });
  protected readonly leaving = computed(() => {
    const inst = this.deck.instrument();
    return !!inst && this.diff.soundKind('instruments', inst.id) === 'DELETED';
  });

  protected fieldText(value: unknown): string {
    return typeof value === 'number' ? `#${String(value)}` : String(value);
  }

  protected press(pitch: number): void {
    const inst = this.deck.instrument();
    if (inst) {
      this.deck.holdKey({ instrument: inst.id, pitch });
    }
  }
}
