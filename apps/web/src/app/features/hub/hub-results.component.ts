import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  ButtonDirective,
  ChipComponent,
  EmptyStateComponent,
  ErrorStateComponent,
  IconComponent,
  MarkComponent,
  SegmentedComponent,
  ShelfComponent,
  ShelfFlyoutDirective,
  ShelfItemDirective,
} from '@naucto/ui';

import { CollectionBoxComponent } from '../../shared/hub/collection-box.component';
import { GameFlyoutComponent } from '../../shared/hub/game-flyout.component';
import type { HubGame } from '../../shared/hub/hub-game';
import { ShelfDiskComponent } from '../../shared/hub/shelf-disk.component';
import { injectCollectionSearch } from '../../shared/queries/collections.queries';
import {
  type HubPeriod,
  injectHubResults,
  type ResultsQuery,
} from '../../shared/queries/hub.queries';
import { injectReleaseTags, type ReleaseSort } from '../../shared/queries/releases.queries';
import { ShelfSkeletonComponent } from './shelf-skeleton.component';
import { capitalised, shelfTag, shelfTitle } from './shelf-title';

type Sorted = 'played' | 'newest';
/** `own` asks for nothing: a shelf's own order, a search's best match first. */
type Order = 'own' | Sorted | HubPeriod;

const SORTS: Record<Sorted, ReleaseSort> = { played: 'popular', newest: 'fresh' };
const PERIODS = ['7d', '30d', '90d', '365d'] as const satisfies readonly HubPeriod[];
/** The shelf ranked over a period, which takes the place of its one own order. */
const RANKED_SHELF = 'popular';

const TAGS_SUGGESTED = 6;
const COLLECTIONS_SHOWN = 12;

/**
 * Everything a search, a tag or a shelf holds, in shelves by the first tag of each game, a page at
 * a time, after the collections a search finds. With nothing to show it offers the tags games
 * carry most, and to make the game.
 */
@Component({
  selector: 'nc-hub-results',
  imports: [
    RouterLink,
    TranslocoDirective,
    ButtonDirective,
    ChipComponent,
    CollectionBoxComponent,
    EmptyStateComponent,
    ErrorStateComponent,
    GameFlyoutComponent,
    IconComponent,
    MarkComponent,
    SegmentedComponent,
    ShelfComponent,
    ShelfDiskComponent,
    ShelfFlyoutDirective,
    ShelfItemDirective,
    ShelfSkeletonComponent,
  ],
  templateUrl: './hub-results.component.html',
  host: { class: 'grid min-h-[60vh] min-w-0 content-start gap-[24px]' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HubResultsComponent {
  /** What is listed; its `sort` is this view's to choose. */
  readonly query = input.required<ResultsQuery>();

  private readonly transloco = inject(TranslocoService);
  private readonly router = inject(Router);

  /** What the results are of, and what they are called. */
  protected readonly head = computed(() => {
    const { shelf, search, tags } = this.query();
    const tag = shelf ? shelfTag(shelf) : (tags ?? null);
    if (tag !== null && !search) {
      return {
        kicker: 'tag',
        title: tag
          .split(',')
          .map((one) => `#${one.trim()}`)
          .join(' '),
      };
    }
    return shelf
      ? { kicker: 'shelf', title: shelfTitle(shelf, this.transloco) }
      : { kicker: 'search', title: this.transloco.translate('hub.results.quoted', { q: search }) };
  });

  private readonly ranked = computed(() => this.query().shelf === RANKED_SHELF);

  /** The order the reader picked. A new view has none yet and opens in its own. */
  protected readonly chosen = linkedSignal<ResultsQuery, Order | undefined>({
    source: this.query,
    computation: () => undefined,
  });
  protected readonly orders = computed(() => {
    const values: readonly Order[] = this.ranked()
      ? [...PERIODS, 'played', 'newest']
      : ['own', 'played', 'newest'];
    return values.map((value) => ({
      value,
      label: this.transloco.translate(
        value === 'own' && this.query().shelf
          ? 'hub.results.sort.shelf'
          : value === 'played' && this.ranked()
            ? 'hub.results.sort.allTime'
            : `hub.results.sort.${value}`,
      ),
    }));
  });

  protected readonly pages = injectHubResults(() => {
    const order = this.chosen();
    return {
      ...this.query(),
      ...(order === 'played' || order === 'newest'
        ? { sort: SORTS[order] }
        : order && order !== 'own'
          ? { period: order }
          : {}),
    };
  });
  /**
   * The order on screen: the one picked, else the view's own. The ranked shelf has a period for
   * its own, which its answer names.
   */
  protected readonly order = computed<Order | undefined>(
    () => this.chosen() ?? (this.ranked() ? this.pages.data()?.pages[0]?.period : 'own'),
  );
  private readonly games = computed(
    () => this.pages.data()?.pages.flatMap((page) => page.games) ?? [],
  );
  protected readonly total = computed(() => this.pages.data()?.pages[0]?.total ?? 0);
  protected readonly left = computed(() => this.total() - this.games().length);

  /**
   * The games by their first tag, in the order each tag first shows up; the untagged come under
   * none. Tags are written freely, so 'Action' and 'action' are one group, under the first spelling.
   */
  protected readonly groups = computed(() => {
    const byTag = new Map<string, { tag: string; games: HubGame[] }>();
    for (const game of this.games()) {
      const tag = game.tags[0] ?? '';
      const key = tag.toLowerCase();
      const group = byTag.get(key);
      if (group) {
        group.games.push(game);
      } else {
        byTag.set(key, { tag, games: [game] });
      }
    }
    return [...byTag.values()].map(({ tag, games }) => ({
      tag,
      label: tag ? capitalised(tag) : this.transloco.translate('hub.results.untagged'),
      games,
    }));
  });

  /** A shelf lists games only; a search lists the collections that match it too. */
  protected readonly collections = injectCollectionSearch(
    () => (this.query().shelf ? undefined : this.query().search),
    COLLECTIONS_SHOWN,
  );
  protected readonly collectionsFound = computed(() => this.collections.data()?.collections ?? []);

  protected play(game: HubGame): void {
    void this.router.navigate(['/play', game.id]);
  }

  protected readonly suggested = injectReleaseTags(
    TAGS_SUGGESTED,
    () => this.pages.isSuccess() && this.total() === 0,
  );
}
