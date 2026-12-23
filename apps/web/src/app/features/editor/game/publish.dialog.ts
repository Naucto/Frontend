import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  projectContentControllerPublish,
  projectContentControllerUnpublish,
  projectContentControllerUpdateRelease,
} from '@naucto/api-client';
import { computeSizeReport, GAME_SIZE_CEILING, type SizeReport } from '@naucto/engine';
import {
  ButtonDirective,
  DialogShellComponent,
  formatBytes,
  IconComponent,
  type IconName,
  MeterComponent,
  NoticeComponent,
} from '@naucto/ui';
import { QueryClient } from '@tanstack/angular-query-experimental';

import { ApiError, unwrap } from '../../../core/api/api-errors';
import {
  injectProjectLimits,
  invalidateProjectHistory,
} from '../../../shared/queries/projects.queries';
import type { SessionSaveService } from '../work-session/session-save.service';
import type { WorkSessionService } from '../work-session/work-session.service';

/** What the game holds, by category, against `GAME_SIZE_CEILING`. */
export function sizeSegments(
  report: SizeReport,
): { label: string; value: number; color: string }[] {
  return [
    { label: `Sprites ${formatBytes(report.sprites)}`, value: report.sprites, color: 'bg-sky' },
    { label: `Music ${formatBytes(report.sound)}`, value: report.sound, color: 'bg-blush' },
    { label: `Map ${formatBytes(report.map)}`, value: report.map, color: 'bg-jade' },
    { label: `Code ${formatBytes(report.code)}`, value: report.code, color: 'bg-gold' },
  ];
}

/** PUBLISH: save, then publish / update the release / unpublish, with the size budget in view. */
@Component({
  selector: 'nc-publish-dialog',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    DialogShellComponent,
    IconComponent,
    MeterComponent,
    NoticeComponent,
  ],
  templateUrl: './publish.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PublishDialogComponent {
  protected readonly data = inject<{
    session: WorkSessionService;
    saves: SessionSaveService;
  }>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly transloco = inject(TranslocoService);
  private readonly queries = inject(QueryClient);
  private readonly limits = injectProjectLimits();
  protected readonly ceiling = GAME_SIZE_CEILING;
  protected readonly lines: readonly { icon: IconName; key: string }[] = [
    { icon: 'play', key: 'play' },
    { icon: 'heart', key: 'like' },
    { icon: 'git-branch', key: 'remix' },
  ];
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);
  protected readonly size = computed(() => computeSizeReport(this.data.session.game));
  protected readonly segments = computed(() => sizeSegments(this.size()));
  /** What the game holds past the ceiling, or nothing. */
  protected readonly overBy = computed(() =>
    this.size().total > this.ceiling ? this.size().total - this.ceiling : null,
  );
  /** The server refused the stored document as too large, on the last publish. */
  private readonly refusedStored = signal(false);
  /**
   * The stored document past the server's cap while the game is within its ceiling: art takes far
   * more room in the document than in the game, and painting over it adds more. Until the server
   * has said its cap, the publish it answers decides.
   */
  protected readonly storedOver = computed(() => {
    if (this.overBy() !== null) {
      return false;
    }
    const cap = this.limits.data()?.maxContentBytes;
    return this.refusedStored() || (cap !== undefined && this.size().encoded > cap);
  });
  protected readonly kb = formatBytes;

  protected async publish(update: boolean): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      await this.data.saves.save({ force: true });
      const id = this.data.session.id;
      unwrap(
        update
          ? await projectContentControllerUpdateRelease({ path: { id } })
          : await projectContentControllerPublish({ path: { id } }),
      );
      // The server names the release it made (release N) in the history, and may have let an old
      // version go to make room for it.
      await Promise.all([
        this.data.saves.refreshProject(),
        invalidateProjectHistory(this.queries, id, 'checkpoints'),
        invalidateProjectHistory(this.queries, id, 'versions'),
      ]);
      this.ref.close(true);
    } catch (error) {
      if (error instanceof ApiError && error.code === 'PROJECT_TOO_LARGE') {
        this.refusedStored.set(true);
        return;
      }
      this.error.set(
        error instanceof ApiError
          ? error.message
          : this.transloco.translate('editor.publishDialog.failed'),
      );
    } finally {
      this.busy.set(false);
    }
  }

  protected async unpublish(): Promise<void> {
    this.busy.set(true);
    this.error.set(null);
    try {
      unwrap(await projectContentControllerUnpublish({ path: { id: this.data.session.id } }));
      await this.data.saves.refreshProject();
      this.ref.close(false);
    } catch (error) {
      this.error.set(
        error instanceof Error
          ? error.message
          : this.transloco.translate('editor.publishDialog.failed'),
      );
    } finally {
      this.busy.set(false);
    }
  }
}
