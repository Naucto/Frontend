import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import type { CollectionDto } from '@naucto/api-client';
import {
  ArrowLinkDirective,
  ButtonDirective,
  ChipComponent,
  DialogService,
  DropZoneDirective,
  ErrorStateComponent,
  IconComponent,
  MarkComponent,
  ShelfComponent,
  ShelfFlyoutDirective,
  ShelfItemDirective,
  SkeletonComponent,
} from '@naucto/ui';

import {
  CollectionDialogComponent,
  type CollectionDialogData,
} from '../../shared/collections/collection.dialog';
import { FloppyComponent } from '../../shared/game-card/floppy.component';
import { CollectionBoxComponent } from '../../shared/hub/collection-box.component';
import { GameFlyoutComponent } from '../../shared/hub/game-flyout.component';
import type { HubGame } from '../../shared/hub/hub-game';
import { ShelfDiskComponent } from '../../shared/hub/shelf-disk.component';
import { GoodStandingAction } from '../../shared/moderation/good-standing-action';
import { injectMyCollections } from '../../shared/queries/collections.queries';
import { injectMyProjects } from '../../shared/queries/projects.queries';
import { PendingImport } from './pending-import';

type Shelf = 'drafts' | 'published' | 'collections';

/**
 * The signed-in person's own shelves: drafts, published games, collections. Each is a carousel;
 * `?all=` opens one of them out into everything it holds.
 */
@Component({
  selector: 'nc-my-games-page',
  imports: [
    ArrowLinkDirective,
    NgTemplateOutlet,
    TranslocoDirective,
    RouterLink,
    ButtonDirective,
    ChipComponent,
    CollectionBoxComponent,
    DropZoneDirective,
    ErrorStateComponent,
    FloppyComponent,
    GameFlyoutComponent,
    IconComponent,
    MarkComponent,
    ShelfComponent,
    ShelfDiskComponent,
    ShelfFlyoutDirective,
    ShelfItemDirective,
    SkeletonComponent,
  ],
  templateUrl: './my-games.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class MyGamesPage {
  readonly all = input<string>();

  protected readonly router = inject(Router);
  private readonly dialogs = inject(DialogService);
  private readonly standing = inject(GoodStandingAction);
  private readonly pending = inject(PendingImport);

  protected readonly query = injectMyProjects(100);
  protected readonly collections = injectMyCollections();

  private readonly projects = computed(() => this.query.data()?.projects ?? []);
  protected readonly drafts = computed(() =>
    this.projects().filter((project) => !project.publishedAt),
  );
  protected readonly published = computed(() =>
    this.projects().filter((project) => !!project.publishedAt),
  );
  /**
   * A shelf leads with what does not exist yet: the game, or the collection, to make. Drafts also
   * offer to bring one back from a file.
   */
  protected readonly draftItems = computed<(HubGame | 'new' | 'import')[]>(() => [
    'new',
    'import',
    ...this.drafts(),
  ]);
  protected readonly collectionItems = computed(() => [null, ...(this.collections.data() ?? [])]);

  protected readonly opened = computed<Shelf | null>(() => {
    const shelf = this.all();
    return shelf === 'drafts' || shelf === 'published' || shelf === 'collections' ? shelf : null;
  });

  protected readonly isGame = (item: HubGame | string): boolean => typeof item !== 'string';
  protected readonly asGame = (item: HubGame | string): HubGame => item as HubGame;

  /** The picker opens on the press itself: a browser opens none for a script after the fact. */
  protected pickFile(picker: HTMLInputElement): void {
    this.standing.run(() => {
      picker.value = '';
      picker.click();
    });
  }

  protected importFile(file: File | undefined): void {
    if (!file) {
      return;
    }
    this.standing.run(() => {
      this.pending.hand(file);
      void this.router.navigate(['/games/import']);
    });
  }

  protected newCollection(): void {
    this.standing.run(() => {
      this.dialogs
        .open<CollectionDialogComponent, CollectionDialogData, CollectionDto>(
          CollectionDialogComponent,
          { width: '520px', data: {} },
        )
        .closed.subscribe((created) => {
          if (created) {
            void this.router.navigate(['/collections', created.id]);
          }
        });
    });
  }
}
