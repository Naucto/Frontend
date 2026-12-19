import { computed, inject, type Signal } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import type { HubResponseDto } from '@naucto/api-client';

import { AuthStore } from '../../core/auth/auth.store';
import type { HeroEntry } from './hero-pile.component';

/** How long a featured game stays in front before the next one takes its place. */
export const TURN_MS = 6000;

/** The games the hub features today, each with the line that says why, from its feed. */
export function injectHeroEntries(feed: () => HubResponseDto | undefined): Signal<HeroEntry[]> {
  const auth = inject(AuthStore);
  const transloco = inject(TranslocoService);
  return computed(() =>
    (feed()?.hero ?? []).map(({ reason, reasonGame, game }) => ({
      reason: transloco.translate(`hub.reason.${reason}`, { name: reasonGame?.name ?? '' }),
      game,
      mine: game.creator.id === auth.user()?.id,
    })),
  );
}
