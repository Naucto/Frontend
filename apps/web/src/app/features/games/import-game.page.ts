import { DOCUMENT } from '@angular/common';
import type { ElementRef } from '@angular/core';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  type OnInit,
  signal,
  viewChild,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { type ImportProjectDto, projectContentControllerImport } from '@naucto/api-client';
import {
  GAME_SCHEMA_VERSION,
  isFromFutureSchema,
  isGameDocument,
  KEYS,
  schemaVersionOf,
} from '@naucto/engine';
import {
  ButtonDirective,
  ErrorStateComponent,
  formatBytes,
  LcdComponent,
  MarkComponent,
  ProgressComponent,
} from '@naucto/ui';
import { QueryClient } from '@tanstack/angular-query-experimental';
import * as Y from 'yjs';

import { ApiError, unwrap } from '../../core/api/api-errors';
import { GoodStandingAction } from '../../shared/moderation/good-standing-action';
import { PROJECT_LIMITS_QUERY } from '../../shared/queries/projects.queries';
import { qk } from '../../shared/queries/query-keys';
import { parseTags } from '../../shared/yjs/project-tags';
import { PendingImport } from './pending-import';

/** What the page is doing, in the order it does it; the bar fills one step at a time. */
const STEPS = ['reading', 'uploading', 'opening'] as const;
type Step = (typeof STEPS)[number];
/** `refused` is too large by the server's word, after the file passed the limit read here. */
type Failure = 'not-game' | 'too-large' | 'refused' | 'newer' | 'suspended' | 'failed';

/**
 * /games/import — brings a game exported from Naucto back as a new draft, then opens it.
 *
 * The page reads the file before sending it: whether it is a game, and whether this build can open
 * it, are the browser's to know, since the server knows nothing of the game's format. It sends the
 * document as it loaded it, with the game's own name and words, so the editor's first open finds the
 * draft already saying what the document says. A game from an older Naucto is brought forward when
 * the editor opens it, as any older game is.
 */
@Component({
  selector: 'nc-import-game-page',
  imports: [
    ButtonDirective,
    ErrorStateComponent,
    LcdComponent,
    MarkComponent,
    ProgressComponent,
    RouterLink,
    TranslocoDirective,
  ],
  templateUrl: './import-game.page.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ImportGamePage implements OnInit {
  private readonly router = inject(Router);
  private readonly qc = inject(QueryClient);
  private readonly transloco = inject(TranslocoService);
  private readonly standing = inject(GoodStandingAction);
  private readonly pending = inject(PendingImport);
  private readonly document = inject(DOCUMENT);
  private readonly picker = viewChild<ElementRef<HTMLInputElement>>('picker');

  protected readonly file = signal<File | null>(null);
  protected readonly step = signal<Step>('reading');
  protected readonly progress = computed(() => STEPS.indexOf(this.step()) + 1);
  protected readonly stepCount = STEPS.length;
  /** Made with an older Naucto, so the editor brings it forward when it opens. */
  protected readonly older = signal(false);
  protected readonly name = signal<string | null>(null);
  protected readonly failure = signal<Failure | null>(null);
  /** The ceiling the file went over, as the server gave it. */
  protected readonly ceiling = signal(0);
  protected readonly formatBytes = formatBytes;
  /**
   * What goes to the server once the file is read, kept so that a failed upload is sent again, and
   * dropped once the server has it, so that nothing sends the same game twice.
   */
  private draft: ImportProjectDto | null = null;

  ngOnInit(): void {
    const file = this.pending.take();
    if (file) {
      void this.importFile(file);
    } else {
      void this.router.navigate(['/games'], { replaceUrl: true });
    }
  }

  protected async importFile(file: File): Promise<void> {
    this.file.set(file);
    this.failure.set(null);
    this.step.set('reading');
    this.older.set(false);
    this.name.set(null);
    this.draft = null;
    try {
      this.ceiling.set((await this.qc.query(PROJECT_LIMITS_QUERY)).maxBlobBytes);
    } catch {
      this.failure.set('failed');
      return;
    }
    if (file.size > this.ceiling()) {
      this.failure.set('too-large');
      return;
    }
    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      // The file went or changed on the disk after it was picked: nothing says it is not a game.
      this.failure.set('failed');
      return;
    }
    const doc = new Y.Doc();
    // Bytes that are no Yjs update throw as they load. A Yjs document of another shape loads, and
    // reads as holding no game, which `isGameDocument` refuses.
    try {
      Y.applyUpdate(doc, bytes);
      if (!isGameDocument(doc)) {
        this.failure.set('not-game');
        return;
      }
      if (isFromFutureSchema(doc)) {
        this.failure.set('newer');
        return;
      }
      this.older.set(schemaVersionOf(doc) < GAME_SCHEMA_VERSION);
      const text = (key: string): string => doc.getText(key).toString().trim();
      const name =
        text(KEYS.projectName) ||
        file.name.replace(/\.ncto$/i, '').trim() ||
        this.transloco.translate('editor.game.namePlaceholder');
      this.name.set(name);
      this.draft = {
        file: new Blob([Y.encodeStateAsUpdate(doc) as BlobPart], {
          type: 'application/octet-stream',
        }),
        name,
        shortDesc: text(KEYS.shortDescription),
        longDesc: text(KEYS.longDescription),
        tags: parseTags(text(KEYS.projectTags)),
      };
    } catch {
      this.failure.set('not-game');
      return;
    } finally {
      doc.destroy();
    }
    await this.upload();
  }

  private async upload(): Promise<void> {
    const draft = this.draft;
    if (!draft) {
      return;
    }
    this.failure.set(null);
    this.step.set('uploading');
    let project: { id: string };
    try {
      project = unwrap(await projectContentControllerImport({ body: draft }));
    } catch (error) {
      // A session that lapsed meanwhile is the shell's to say; trying again then asks to sign in.
      this.failure.set(
        error instanceof ApiError && error.status === 413
          ? 'refused'
          : error instanceof ApiError && error.code === 'ACCOUNT_SUSPENDED'
            ? 'suspended'
            : 'failed',
      );
      return;
    }
    // The draft exists now. Whatever fails from here (the editor's code not arriving) is no failed
    // import, and goes to the error handler rather than offer to send the game again.
    this.draft = null;
    this.step.set('opening');
    await this.qc.invalidateQueries({ queryKey: qk.projectsAll() });
    await this.router.navigate(['/edit', project.id], { replaceUrl: true });
  }

  protected retry(): void {
    switch (this.failure()) {
      case 'newer':
        this.document.location.reload();
        return;
      case 'failed': {
        const file = this.file();
        this.standing.run(() => void (this.draft ? this.upload() : file && this.importFile(file)));
        return;
      }
      default: {
        // Run on the press itself, or the browser opens no picker.
        this.standing.run(() => {
          const picker = this.picker()?.nativeElement;
          if (picker) {
            picker.value = '';
            picker.click();
          }
        });
      }
    }
  }

  protected picked(input: HTMLInputElement): void {
    const file = input.files?.[0];
    if (file) {
      void this.importFile(file);
    }
  }
}
