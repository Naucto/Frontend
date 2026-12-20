import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import type { ElementRef } from '@angular/core';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ButtonDirective,
  ChipComponent,
  DialogShellComponent,
  MarkComponent,
  SliderComponent,
} from '@naucto/ui';

import type { DiskStyle } from '../../../shared/game-card/disk-style';
import { FloppyComponent } from '../../../shared/game-card/floppy.component';
import { CLIP_SECONDS } from './clip-recorder.service';
import { clock } from './clock';
import { CropStageComponent } from './crop-stage.component';
import { centredWindow, cutFrame, type FrameWindow, type PictureSize } from './frame-window';

export interface FrameDialogData {
  kind: 'cover' | 'clip';
  /** Where the picture or the video is read from: an object URL the opener revokes. */
  url: string;
  picture: PictureSize;
  /** How long a video runs, in seconds. */
  seconds: number;
  /** The game's disk, as a shelf will show it. */
  disk: DiskStyle;
  by: string;
  likes: number | null;
  comments: number | null;
}

/** A cover is cut here and answered as its PNG; a clip is answered as what to keep of the video. */
export type FrameDialogResult =
  { kind: 'cover'; png: Blob } | { kind: 'clip'; window: FrameWindow; start: number };

/**
 * Frame the cover or the clip: the whole picture with the 5:4 window dragged over it, the foot a
 * shelf hides dithered, and the disk beside it showing the result as the window moves. A video
 * longer than a clip also chooses where the stretch it keeps starts.
 */
@Component({
  selector: 'nc-frame-dialog',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    ChipComponent,
    CropStageComponent,
    DialogShellComponent,
    FloppyComponent,
    MarkComponent,
    SliderComponent,
  ],
  templateUrl: './frame.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FrameDialog {
  protected readonly data = inject<FrameDialogData>(DIALOG_DATA);
  private readonly ref = inject<DialogRef<FrameDialogResult>>(DialogRef);

  protected readonly CLIP_SECONDS = CLIP_SECONDS;
  protected readonly clock = clock;
  protected readonly window = signal(centredWindow(this.data.picture));
  protected readonly start = signal(0);
  /** The last start a video may take and still fill a clip; 0 when it runs no longer than one. */
  protected readonly latestStart = Math.max(0, Math.floor(this.data.seconds - CLIP_SECONDS));
  /** The window as the disk shows it, cut from what the stage shows now. */
  protected readonly preview = signal<string | null>(null);
  protected readonly saving = signal(false);
  protected readonly media = viewChild<ElementRef<HTMLImageElement | HTMLVideoElement>>('media');
  protected readonly isVideo = this.data.kind === 'clip';
  protected readonly keptSeconds = computed(() =>
    Math.min(CLIP_SECONDS, this.data.seconds - this.start()),
  );

  /** Set while a cut is under way: a move meanwhile asks for one more once it lands. */
  private cutting = false;
  private cutAgain = false;

  /** Cuts the window out of what the stage shows, one cut at a time, the last one asked winning. */
  protected async refresh(): Promise<void> {
    const media = this.media()?.nativeElement;
    if (!media) {
      return;
    }
    if (this.cutting) {
      this.cutAgain = true;
      return;
    }
    this.cutting = true;
    try {
      if (media instanceof HTMLImageElement) {
        await media.decode();
      }
      if (
        media instanceof HTMLVideoElement &&
        media.readyState < HTMLMediaElement.HAVE_CURRENT_DATA
      ) {
        return;
      }
      const png = await cutFrame(media, this.window());
      if (png) {
        this.swapPreview(URL.createObjectURL(png));
      }
    } catch {
      // A frame the browser cannot draw yet: the disk keeps the last cut until the next one.
    } finally {
      this.cutting = false;
    }
    if (this.cutAgain) {
      this.cutAgain = false;
      await this.refresh();
    }
  }

  private swapPreview(url: string | null): void {
    const old = this.preview();
    if (old) {
      URL.revokeObjectURL(old);
    }
    this.preview.set(url);
  }

  /**
   * The video loops over the stretch it keeps, so what plays is what the clip will hold: a video
   * no longer than a clip loops whole on its own, a longer one is sent back to where it starts.
   */
  protected loop(video: HTMLVideoElement): void {
    if (video.currentTime < this.start() || video.currentTime >= this.start() + CLIP_SECONDS) {
      video.currentTime = this.start();
    }
    void this.refresh();
  }

  protected startAt(seconds: number): void {
    this.start.set(seconds);
    const media = this.media()?.nativeElement;
    if (media instanceof HTMLVideoElement) {
      media.currentTime = seconds;
    }
  }

  protected centre(): void {
    this.window.set(centredWindow(this.data.picture));
  }

  protected cancel(): void {
    this.ref.close();
  }

  protected async save(): Promise<void> {
    if (this.isVideo) {
      this.ref.close({ kind: 'clip', window: this.window(), start: this.start() });
      return;
    }
    const media = this.media()?.nativeElement;
    if (!media) {
      return;
    }
    this.saving.set(true);
    try {
      await (media instanceof HTMLImageElement ? media.decode() : Promise.resolve());
      const png = await cutFrame(media, this.window());
      if (png) {
        this.ref.close({ kind: 'cover', png });
      }
    } finally {
      this.saving.set(false);
    }
  }

  constructor() {
    effect(() => {
      this.window();
      void this.refresh();
    });
    inject(DestroyRef).onDestroy(() => {
      this.swapPreview(null);
    });
  }
}
