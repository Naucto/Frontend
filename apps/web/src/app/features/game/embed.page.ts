import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { Game } from '@naucto/engine';
import { ArrowLinkDirective, ErrorStateComponent, SkeletonComponent } from '@naucto/ui';

import { ApiError } from '../../core/api/api-errors';
import { injectPageTitle } from '../../core/seo/page-title';
import { GameScreenComponent } from '../../shared/game-screen/game-screen.component';
import { injectRelease, injectReleaseContentUrl } from '../../shared/queries/releases.queries';
import { PlayTrackingDirective } from './play-tracking.directive';
import { ReleaseGameService } from './release-game.service';

/**
 * A published game alone, for another site to show in an iframe: the screen, the game's name and
 * a way to its page on Naucto. nginx lets any site frame this address and no other. The game
 * waits for a press over its cover, unless the address asks it to start on its own
 * (`?autoplay=1`), as on its page.
 */
@Component({
  selector: 'nc-embed-page',
  imports: [
    TranslocoDirective,
    ArrowLinkDirective,
    ErrorStateComponent,
    SkeletonComponent,
    GameScreenComponent,
    PlayTrackingDirective,
  ],
  templateUrl: './embed.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class EmbedPage {
  readonly id = input.required<string>();
  /** Read from the query: `1` or `true` starts the game once it is loaded. */
  readonly autoplay = input(false, {
    transform: (value: string | undefined) => value === '1' || value === 'true',
  });

  private readonly loader = inject(ReleaseGameService);
  protected readonly release = injectRelease(() => this.id());
  private readonly contentUrl = injectReleaseContentUrl(() => this.id());
  protected readonly game = signal<Game | null>(null);
  private readonly contentFailed = signal(false);

  /** The page of the game on Naucto, opened outside the frame. */
  protected readonly pageUrl = computed(() => `/play/${this.id()}`);

  /** Why the game is not on screen, as the title and the body of a translation, or null. */
  protected readonly failure = computed<{ title: string; body: string } | null>(() => {
    const error = this.release.error() ?? this.contentUrl.error();
    if (error instanceof ApiError && error.status === 404) {
      return { title: 'notFound.title', body: 'notFound.body' };
    }
    if (error instanceof ApiError && error.code === 'PROJECT_HIDDEN') {
      return { title: 'game.unavailableTitle', body: 'game.unavailable' };
    }
    if (error || this.contentFailed()) {
      return { title: 'game.loadFailedTitle', body: 'game.loadFailedContent' };
    }
    return null;
  });

  constructor() {
    injectPageTitle(() => this.release.data()?.name);
    effect(() => {
      const url = this.contentUrl.data();
      const id = this.id();
      if (!url) {
        return;
      }
      untracked(() => {
        void this.loader
          .load(url)
          .then((game) => {
            if (this.id() === id) {
              this.game.set(game);
            }
          })
          .catch(() => {
            if (this.id() === id) {
              this.contentFailed.set(true);
            }
          });
      });
    });
  }
}
