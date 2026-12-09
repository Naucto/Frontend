import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { PRESENCE_FRAMES, PresenceTagComponent } from '@naucto/ui';

import type { Collaborator } from '../work-session/session-presence.service';
import type { SoundWindow } from './sound.store';
import { SoundDeck } from './sound-deck';

@Component({
  selector: 'nc-sound-peers',
  imports: [PresenceTagComponent],
  templateUrl: './sound-peers.component.html',
  host: { class: 'pointer-events-none absolute inset-0 z-30' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SoundPeersComponent {
  readonly window = input.required<SoundWindow>();
  private readonly deck = inject(SoundDeck);
  private readonly transloco = inject(TranslocoService);
  protected readonly here = computed(() => this.deck.peers().get(this.window()) ?? []);
  protected readonly frame = computed(() => {
    const first = this.here()[0];
    return first ? PRESENCE_FRAMES[first.colour] : '';
  });

  protected placeOf(peer: Collaborator): string {
    const view = peer.view;
    const [kind, key] = view?.pane === this.window() ? (view.item ?? '').split(/:(.*)/) : [];
    if (!kind || key === undefined) {
      return '';
    }
    return kind === 'instrument'
      ? (this.deck.library.instruments().get(key)?.name ?? '')
      : this.transloco.translate(`editor.sound.peerOn.${kind}`, { n: key.padStart(2, '0') });
  }
}
