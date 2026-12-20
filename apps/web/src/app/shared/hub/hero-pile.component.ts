import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  model,
  output,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  AvatarComponent,
  ChipComponent,
  FitTextDirective,
  ScrambleDirective,
  StatComponent,
} from '@naucto/ui';

import { CarouselHoldDirective } from './carousel-hold.directive';
import { DiskFanComponent } from './disk-fan.component';
import { HeroBackdropComponent } from './hero-backdrop.component';
import type { HubGame } from './hub-game';

export interface HeroEntry {
  /** Why this game is here, as the line above its name. */
  reason: string;
  game: HubGame;
  /** The viewer's own game: said beside the reason, and in no need of a byline. */
  mine?: boolean;
}

/**
 * The hub's hero: a few featured games as a fan of disks, the one in front told on the left over
 * its own cover or clip. Pressing the disk in front is `picked`.
 *
 * The name and description that change through a scramble are hidden from a screen reader, which
 * reads the fan's status line instead.
 */
@Component({
  selector: 'nc-hero-pile',
  imports: [
    TranslocoDirective,
    AvatarComponent,
    ChipComponent,
    DiskFanComponent,
    FitTextDirective,
    HeroBackdropComponent,
    ScrambleDirective,
    StatComponent,
  ],
  templateUrl: './hero-pile.component.html',
  host: { class: 'block min-w-0' },
  hostDirectives: [CarouselHoldDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeroPileComponent {
  readonly entries = input.required<readonly HeroEntry[]>();
  /** The disk in front, from 0. */
  readonly index = model(0);
  /** The disk in front was pressed. */
  readonly picked = output<HubGame>();

  protected readonly entry = computed(
    () => this.entries()[Math.max(0, Math.min(this.index(), this.entries().length - 1))],
  );
  protected readonly games = computed(() => this.entries().map((entry) => entry.game));
  /** Its pause button stops the clip behind as well as the turn. */
  protected readonly hold = inject(CarouselHoldDirective);
}
