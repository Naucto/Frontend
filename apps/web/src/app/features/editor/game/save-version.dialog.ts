import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  ButtonDirective,
  DialogShellComponent,
  FieldComponent,
  InputDirective,
  NoticeComponent,
  ToastService,
} from '@naucto/ui';

import {
  injectProjectCheckpoints,
  injectProjectLimits,
  injectProjectVersions,
} from '../../../shared/queries/projects.queries';
import type { SessionSaveService } from '../work-session/session-save.service';

export interface SaveVersionDialogData {
  projectId: string;
  saves: SessionSaveService;
}

/**
 * Name the current state as a version. The count against the cap, what reusing a name does and a
 * named version the save would let go are stated before the button.
 */
@Component({
  selector: 'nc-save-version-dialog',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    DialogShellComponent,
    FieldComponent,
    InputDirective,
    NoticeComponent,
  ],
  templateUrl: './save-version.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SaveVersionDialog {
  protected readonly data = inject<SaveVersionDialogData>(DIALOG_DATA);
  protected readonly ref = inject<DialogRef<boolean>>(DialogRef);
  private readonly toasts = inject(ToastService);
  private readonly transloco = inject(TranslocoService);
  protected readonly nameMax = 32;

  protected readonly name = signal('');
  protected readonly saving = signal(false);
  private readonly checkpoints = injectProjectCheckpoints(() => this.data.projectId);
  private readonly autosaves = injectProjectVersions(() => this.data.projectId);
  private readonly limits = injectProjectLimits();
  protected readonly releases = computed(() => this.checkpoints.data() ?? []);
  /** Versions a project keeps, autosaves and named ones together, once the server has said. */
  protected readonly maxVersions = computed(() => this.limits.data()?.maxVersions);
  protected readonly count = computed(
    () => this.releases().length + (this.autosaves.data() ?? []).length,
  );
  protected readonly overwriting = computed(() => {
    const name = this.name().trim();
    return this.releases().some((release) => release.name === name);
  });
  /**
   * The named version this save may push out. At the cap, the server lets the older autosaves go
   * first and keeps the newest, so a named one goes only once a single autosave is left. Saving a
   * version saves the game first, which may open a new autosave, so that holds even for a name that
   * is only rewritten; it is "may" because whether a new autosave opens is the server's to decide.
   * Rewriting the oldest itself lets nothing else go: the server drops it before the save writes it
   * again.
   */
  protected readonly pushedOut = computed(() => {
    const max = this.maxVersions();
    if (max === undefined || this.count() < max || (this.autosaves.data() ?? []).length > 1) {
      return null;
    }
    const [oldest] = [...this.releases()].sort((a, b) =>
      (a.when ?? '').localeCompare(b.when ?? ''),
    );
    return oldest && oldest.name !== this.name().trim() ? oldest.name : null;
  });
  protected readonly canSave = computed(() => !!this.name().trim() && !this.saving());

  protected async submit(): Promise<void> {
    if (!this.canSave()) {
      return;
    }
    const saves = this.data.saves;
    const name = this.name().trim();
    this.saving.set(true);
    try {
      if (saves.dirty()) {
        await saves.save({ force: true });
      }
      await saves.saveCheckpoint(name);
      this.toasts.show(this.transloco.translate('editor.game.versionSaved', { name }), 'success');
      this.ref.close(true);
    } catch {
      this.toasts.show(this.transloco.translate('editor.game.versionSaveFailed'), 'error');
    } finally {
      this.saving.set(false);
    }
  }
}
