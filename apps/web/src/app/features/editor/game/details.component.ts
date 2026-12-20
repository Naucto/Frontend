import { DOCUMENT } from '@angular/common';
import type { ElementRef } from '@angular/core';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  model,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  projectControllerRemoveClip,
  projectControllerUploadProjectImage,
} from '@naucto/api-client';
import { SCREEN_HEIGHT, SCREEN_WIDTH } from '@naucto/engine';
import {
  ChipComponent,
  closedBy,
  DialogService,
  FieldComponent,
  formatBytes,
  HelpDotComponent,
  IconComponent,
  InputDirective,
  LabelComponent,
  MarkComponent,
  MediaActionDirective,
  MediaFrameComponent,
  TagInputComponent,
  ToastService,
} from '@naucto/ui';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { firstValueFrom } from 'rxjs';

import { ApiError, unwrap } from '../../../core/api/api-errors';
import { diskStyleFor } from '../../../shared/game-card/disk-style';
import { frameToPng } from '../../../shared/game-screen/frame-to-png';
import { RuntimeHostService } from '../../../shared/game-screen/runtime-host.service';
import { qk } from '../../../shared/queries/query-keys';
import { injectProjectImage } from '../../../shared/queries/releases.queries';
import { SessionSaveService } from '../work-session/session-save.service';
import { WorkSessionService } from '../work-session/work-session.service';
import { CLIP_SECONDS, ClipRecorder } from './clip-recorder.service';
import { clock } from './clock';
import { CropStageComponent } from './crop-stage.component';
import { FrameDialog, type FrameDialogData, type FrameDialogResult } from './frame.dialog';
import { FRAME_HEIGHT, FRAME_WIDTH, type PictureSize } from './frame-window';

// The `maxLength`s of `UpdateProjectDto` in the API's schema, not a house style: the field has to
// stop the typing rather than let a save fail on it. The generated client carries no constraints.
const NAME_MAX = 25;
const SUMMARY_MAX = 50;
const DESCRIPTION_MAX = 300;
const TAGS_MAX = 10;

const COVER_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
/** The two containers the API takes a clip in, which are the ones a video is imported from. */
const CLIP_TYPES = ['video/webm', 'video/mp4'];

/** Why the server did not take the cover. */
type CoverIssue = 'not-picture' | 'too-heavy' | 'shape' | 'refused';

/**
 * How long a video runs. One recorded in a browser states no length until it has been played to
 * its end, and answers `Infinity` until then: seeking past the end makes the browser find it, and
 * the video is put back at its start.
 */
function videoLength(video: HTMLVideoElement): Promise<number> {
  if (Number.isFinite(video.duration)) {
    return Promise.resolve(video.duration);
  }
  return new Promise((resolve) => {
    const found = (): void => {
      if (Number.isFinite(video.duration)) {
        video.removeEventListener('durationchange', found);
        video.currentTime = 0;
        resolve(video.duration);
      }
    };
    video.addEventListener('durationchange', found);
    video.currentTime = Number.MAX_SAFE_INTEGER;
  });
}

/**
 * The Details tab: the cover and the clip as two blocks of the disk's shape, then the words the
 * game is listed under. A cover is grabbed from the game running in the sidebar or brought in as a
 * picture, a clip recorded from that game or brought in as a video; either is framed to the disk
 * before it is kept.
 */
@Component({
  selector: 'nc-game-details',
  imports: [
    FormsModule,
    TranslocoDirective,
    ChipComponent,
    CropStageComponent,
    FieldComponent,
    HelpDotComponent,
    IconComponent,
    InputDirective,
    LabelComponent,
    MarkComponent,
    MediaActionDirective,
    MediaFrameComponent,
    TagInputComponent,
  ],
  templateUrl: './details.component.html',
  host: { class: '@container block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DetailsComponent {
  readonly name = model.required<string>();
  readonly summary = model.required<string>();
  readonly description = model.required<string>();
  readonly tags = model.required<string[]>();

  protected readonly NAME_MAX = NAME_MAX;
  protected readonly SUMMARY_MAX = SUMMARY_MAX;
  protected readonly DESCRIPTION_MAX = DESCRIPTION_MAX;
  protected readonly TAGS_MAX = TAGS_MAX;
  protected readonly CLIP_SECONDS = CLIP_SECONDS;
  protected readonly clock = clock;
  protected readonly formatBytes = formatBytes;
  protected readonly coverAccept = COVER_TYPES.join(',');
  protected readonly clipAccept = CLIP_TYPES.join(',');
  protected readonly FRAME_WIDTH = FRAME_WIDTH;
  protected readonly FRAME_HEIGHT = FRAME_HEIGHT;

  protected readonly session = inject(WorkSessionService);
  /**
   * The actions along the foot of the cover and of the clip are drawn here and not by the kit,
   * so they ask the scope themselves.
   */
  protected readonly closed = closedBy(() => false);
  protected readonly recorder = inject(ClipRecorder);
  private readonly saves = inject(SessionSaveService);
  private readonly runtime = inject(RuntimeHostService);
  private readonly toasts = inject(ToastService);
  private readonly qc = inject(QueryClient);
  private readonly dialogs = inject(DialogService);
  private readonly transloco = inject(TranslocoService);
  private readonly doc = inject(DOCUMENT);

  protected readonly cover = injectProjectImage(() => this.session.id);
  protected readonly coverIssue = signal<CoverIssue | null>(null);
  protected readonly clipUrl = computed(() => this.session.project()?.clipUrl ?? null);
  /** How long the stored clip runs, read off the clip itself. */
  protected readonly clipSeconds = signal<number | null>(null);
  /** To the nearest second: a clip stopped at the limit runs a few frames short of it. */
  protected readonly clipLength = computed(() => {
    const seconds = this.clipSeconds();
    return seconds === null ? null : clock(Math.round(seconds));
  });
  /** How far through its loop the stored clip is, 0 to 1. */
  protected readonly clipProgress = signal(0);
  protected readonly clipBytes = signal<number | null>(null);
  protected readonly secondsLeft = computed(() =>
    Math.ceil(CLIP_SECONDS - this.recorder.elapsed()),
  );
  private readonly live = viewChild<ElementRef<HTMLVideoElement>>('live');

  /** Opens the framing of a picture or a video, and answers what was kept, if anything. */
  private frame(
    kind: FrameDialogData['kind'],
    url: string,
    picture: PictureSize,
    seconds = 0,
  ): Promise<FrameDialogResult | undefined> {
    const project = this.session.project();
    const ref = this.dialogs.open<FrameDialog, FrameDialogData, FrameDialogResult>(FrameDialog, {
      width: '980px',
      ariaLabel: this.transloco.translate(
        kind === 'cover' ? 'editor.game.frame.coverTitle' : 'editor.game.frame.clipTitle',
      ),
      data: {
        kind,
        url,
        picture,
        seconds,
        disk: diskStyleFor({ id: this.session.id, disk: project?.disk ?? null }),
        by: project?.creator.username ?? '',
        likes: project?.likes ?? null,
        comments: project?.commentCount ?? null,
      },
    });
    return firstValueFrom(ref.closed);
  }

  private async uploadCover(png: Blob): Promise<void> {
    try {
      unwrap(
        await projectControllerUploadProjectImage({
          path: { id: this.session.id },
          body: { file: png },
        }),
      );
    } catch (error) {
      // A 4xx is the server's answer about this cover; anything else (no network, a timeout, a
      // 5xx) says nothing about it, and the same cover may be saved again.
      if (!(error instanceof ApiError) || error.status < 400 || error.status >= 500) {
        this.toasts.show(this.transloco.translate('editor.game.coverFailed'), 'error');
        return;
      }
      this.coverIssue.set(
        error.status === 413
          ? 'too-heavy'
          : error.code === 'COVER_SHAPE'
            ? 'shape'
            : error.status === 422
              ? 'not-picture'
              : 'refused',
      );
      return;
    }
    // A card resolves its cover from the release's picture first and the draft's second, so
    // dropping only the draft's key leaves a published game showing its old cover everywhere it
    // is listed — for the length of that key's staleTime, on a screen you have already left.
    await Promise.all([
      this.qc.invalidateQueries({ queryKey: qk.projectImage(this.session.id) }),
      this.qc.invalidateQueries({ queryKey: qk.releaseImage(this.session.id) }),
    ]);
    this.toasts.show(this.transloco.translate('editor.game.coverUpdated'), 'success');
  }

  /** Frames a picture and keeps the cover cut from it; the picture itself is not kept. */
  private async frameCover(picture: Blob, size: PictureSize): Promise<void> {
    const url = URL.createObjectURL(picture);
    try {
      const framed = await this.frame('cover', url, size);
      if (framed?.kind === 'cover') {
        await this.uploadCover(framed.png);
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  protected async grabFrame(): Promise<void> {
    this.coverIssue.set(null);
    const rgba = this.runtime.screenshot();
    if (!rgba) {
      this.toasts.show(this.transloco.translate('editor.game.grabNeedsRun'), 'warning');
      return;
    }
    const png = await frameToPng(rgba);
    if (png) {
      await this.frameCover(png, { width: SCREEN_WIDTH, height: SCREEN_HEIGHT });
    }
  }

  protected async pickCover(file: File): Promise<void> {
    this.coverIssue.set(null);
    if (this.closed()) {
      return;
    }
    // Decoded once to learn its size: what a browser cannot decode is no picture for a cover.
    const decoded = COVER_TYPES.includes(file.type)
      ? await createImageBitmap(file).catch(() => null)
      : null;
    if (!decoded) {
      this.coverIssue.set('not-picture');
      return;
    }
    const size = { width: decoded.width, height: decoded.height };
    decoded.close();
    await this.frameCover(file, size);
  }

  protected async upload(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      await this.pickCover(file);
    }
  }

  /** The size and length of a video, read off a copy of it nobody sees; null when unreadable. */
  private measureVideo(url: string): Promise<(PictureSize & { seconds: number }) | null> {
    const video = this.doc.createElement('video');
    video.muted = true;
    video.preload = 'metadata';
    return new Promise((resolve) => {
      video.addEventListener(
        'error',
        () => {
          resolve(null);
        },
        { once: true },
      );
      video.addEventListener(
        'loadedmetadata',
        () => {
          void videoLength(video).then((seconds) => {
            resolve(
              video.videoWidth > 0
                ? { width: video.videoWidth, height: video.videoHeight, seconds }
                : null,
            );
            video.removeAttribute('src');
            video.load();
          });
        },
        { once: true },
      );
      video.src = url;
    });
  }

  protected async importClip(file: File): Promise<void> {
    this.recorder.issue.set(null);
    if (this.closed() || this.recorder.phase() !== 'ready') {
      return;
    }
    const url = URL.createObjectURL(file);
    try {
      const video = CLIP_TYPES.includes(file.type) ? await this.measureVideo(url) : null;
      if (!video) {
        this.recorder.issue.set('unreadable');
        return;
      }
      const framed = await this.frame('clip', url, video, video.seconds);
      if (framed?.kind === 'clip') {
        await this.recorder.importVideo(url, framed.window, framed.start, video.seconds);
      }
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  protected async pickClip(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (file) {
      await this.importClip(file);
    }
  }

  protected readLength(video: HTMLVideoElement): void {
    void videoLength(video).then((seconds) => {
      this.clipSeconds.set(seconds);
    });
  }

  protected follow(video: HTMLVideoElement): void {
    const length = this.clipSeconds();
    this.clipProgress.set(length ? Math.min(1, video.currentTime / length) : 0);
  }

  protected async removeClip(): Promise<void> {
    const confirmed = await this.dialogs.confirmDanger({
      title: this.transloco.translate('editor.game.clip.deleteTitle'),
      message: this.transloco.translate('editor.game.clip.deleteHint'),
      confirmLabel: this.transloco.translate('editor.game.delete'),
    });
    if (!confirmed) {
      return;
    }
    this.recorder.issue.set(null);
    try {
      unwrap(await projectControllerRemoveClip({ path: { id: this.session.id } }));
      this.recorder.recordedBytes.set(null);
      await this.saves.refreshProject();
    } catch {
      this.recorder.issue.set('refused');
    }
  }

  constructor() {
    effect(() => {
      const video = this.live()?.nativeElement;
      if (video) {
        video.srcObject = this.recorder.stream();
      }
    });
    effect((onCleanup) => {
      const url = this.clipUrl();
      const recorded = untracked(this.recorder.recordedBytes);
      this.clipSeconds.set(null);
      this.clipProgress.set(0);
      this.clipBytes.set(recorded);
      if (!url || recorded !== null) {
        return;
      }
      // Asked of where the clip is stored, which may not let a page read its headers: the weight
      // is then left unsaid.
      const asked = new AbortController();
      onCleanup(() => {
        asked.abort();
      });
      fetch(url, { method: 'HEAD', signal: asked.signal })
        .then((answer) => {
          const bytes = Number(answer.headers.get('content-length'));
          if (answer.ok && bytes > 0) {
            this.clipBytes.set(bytes);
          }
        })
        .catch(() => undefined);
    });
  }
}
