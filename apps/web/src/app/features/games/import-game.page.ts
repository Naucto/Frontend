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
type Failure = 'not-game' | 'too-large' | 'newer' | 'suspended' | 'failed';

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
  /** What goes to the server once the file is read, kept so that a failed upload is sent again. */
  private draft: ImportProjectDto | null = null;

  ngOnInit(): void {
    const file = this.pending.take();
    if (file) {
      void this.read(file);
    } else {
      void this.router.navigate(['/games'], { replaceUrl: true });
    }
  }

  protected async read(file: File): Promise<void> {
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
    const doc = new Y.Doc();
    // Bytes that are no Yjs update throw as they load, and a document shaped otherwise throws as it
    // is read: both are a file that is not a game.
    try {
      Y.applyUpdate(doc, new Uint8Array(await file.arrayBuffer()));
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
    try {
      const project = unwrap(await projectContentControllerImport({ body: draft }));
      this.step.set('opening');
      await this.qc.invalidateQueries({ queryKey: qk.projectsAll() });
      await this.router.navigate(['/edit', project.id], { replaceUrl: true });
    } catch (error) {
      // A session that lapsed meanwhile is the shell's to say; trying again then asks to sign in.
      this.failure.set(
        error instanceof ApiError && error.status === 413
          ? 'too-large'
          : error instanceof ApiError && error.code === 'ACCOUNT_SUSPENDED'
            ? 'suspended'
            : 'failed',
      );
    }
  }

  protected retry(): void {
    switch (this.failure()) {
      case 'newer':
        this.document.location.reload();
        return;
      case 'failed': {
        const file = this.file();
        this.standing.run(() => void (this.draft ? this.upload() : file && this.read(file)));
        return;
      }
      default: {
        const picker = this.picker()?.nativeElement;
        if (picker) {
          picker.value = '';
          picker.click();
        }
      }
    }
  }

  protected picked(input: HTMLInputElement): void {
    const file = input.files?.[0];
    if (file) {
      void this.read(file);
    }
  }
}
