import { DOCUMENT } from '@angular/common';
import { DestroyRef, effect, inject, Injectable, signal, untracked } from '@angular/core';
import { projectControllerUploadClip } from '@naucto/api-client';

import { ApiError, unwrap } from '../../../core/api/api-errors';
import { RuntimeHostService } from '../../../shared/game-screen/runtime-host.service';
import { SessionSaveService } from '../work-session/session-save.service';
import { WorkSessionService } from '../work-session/work-session.service';
import {
  centredWindow,
  drawsCrisp,
  FRAME_HEIGHT,
  FRAME_WIDTH,
  type FrameWindow,
} from './frame-window';

/** The longest a clip runs, in seconds. */
export const CLIP_SECONDS = 25;

/** The size the API refuses a clip past. */
const CLIP_MAX_BYTES = 4 * 1024 * 1024;

/** At this rate a clip of {@link CLIP_SECONDS} stays under {@link CLIP_MAX_BYTES}. */
const CLIP_BITS_PER_SECOND = 1_000_000;

const CLIP_FRAMES_PER_SECOND = 30;

/** In the order they are tried: the first one this browser records wins. */
const CLIP_TYPES = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/mp4'];

/** Why there is no clip where one was asked for. */
export type ClipIssue =
  'idle' | 'paused' | 'halted' | 'unsupported' | 'empty' | 'too-large' | 'refused' | 'unreadable';

/** A canvas of the clip's size, and the context that draws on it. */
function frameCanvas(doc: Document): {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D | null;
} {
  const canvas = doc.createElement('canvas');
  canvas.width = FRAME_WIDTH;
  canvas.height = FRAME_HEIGHT;
  return { canvas, context: canvas.getContext('2d') };
}

/**
 * Makes the project's clip, framed to the disk's 5:4 at 450×360 and without sound, for
 * {@link CLIP_SECONDS} at most: either recorded from the editor's running game, the window kept
 * moved while it runs, or played through from a video brought in, in real time. A recording follows
 * the game: one that stops running ends the recording, since a canvas nobody draws to gives no
 * frames.
 */
@Injectable()
export class ClipRecorder {
  private readonly runtime = inject(RuntimeHostService);
  private readonly session = inject(WorkSessionService);
  private readonly saves = inject(SessionSaveService);
  private readonly doc = inject(DOCUMENT);

  readonly phase = signal<'ready' | 'recording' | 'framing' | 'saving'>('ready');
  /** How long the recording has run, in seconds. */
  readonly elapsed = signal(0);
  readonly issue = signal<ClipIssue | null>(null);
  /**
   * What is being made, for a picture of it beside the controls: the whole game screen while it is
   * recorded, to move the window over, and the clip itself while a video is framed.
   */
  readonly stream = signal<MediaStream | null>(null);
  /** The size of the game screen being recorded, in its own pixels. */
  readonly screen = signal({ width: 0, height: 0 });
  /** The part of the game screen the recording keeps; moved while it runs. */
  readonly window = signal<FrameWindow>({ x: 0, y: 0, width: 0, height: 0 });
  /** How far an imported video is through being framed, in seconds of what it keeps. */
  readonly framed = signal<{ done: number; of: number } | null>(null);
  /** The weight of the clip just made, which the server does not say of a stored one. */
  readonly recordedBytes = signal<number | null>(null);

  private recorder: MediaRecorder | null = null;
  private clock: ReturnType<typeof setInterval> | undefined;
  /** Ends what an import has under way, the video and the drawing. */
  private endImport: (() => void) | null = null;
  /** Ends an import under way and keeps nothing of it. */
  private dropImport: (() => void) | null = null;
  /** Set when the page is left mid-recording: what was captured is dropped, not sent. */
  private dropped = false;

  private async save(clip: Blob): Promise<void> {
    if (clip.size === 0) {
      this.issue.set('empty');
      return;
    }
    if (clip.size > CLIP_MAX_BYTES) {
      this.issue.set('too-large');
      return;
    }
    this.phase.set('saving');
    try {
      unwrap(
        await projectControllerUploadClip({ path: { id: this.session.id }, body: { file: clip } }),
      );
      this.recordedBytes.set(clip.size);
      await this.saves.refreshProject();
    } catch (error) {
      this.issue.set(error instanceof ApiError && error.status === 413 ? 'too-large' : 'refused');
    } finally {
      this.phase.set('ready');
    }
  }

  /** The first type this browser records, or null when it records none. */
  private recordableType(): string | null {
    return typeof MediaRecorder === 'undefined'
      ? null
      : (CLIP_TYPES.find((candidate) => MediaRecorder.isTypeSupported(candidate)) ?? null);
  }

  /**
   * Records the stream of the clip's canvas. Once it stops, `ended` runs and says whether what was
   * recorded is the clip, which is then sent.
   */
  private encode(stream: MediaStream, type: string, ended: () => boolean): void {
    const recorder = new MediaRecorder(stream, {
      mimeType: type,
      videoBitsPerSecond: CLIP_BITS_PER_SECOND,
    });
    const chunks: Blob[] = [];
    recorder.addEventListener('dataavailable', (event) => {
      chunks.push(event.data);
    });
    recorder.addEventListener('stop', () => {
      for (const track of stream.getTracks()) {
        track.stop();
      }
      const kept = ended();
      this.phase.set('ready');
      // It ends by itself, and may do so once somebody else is signed in.
      if (kept && !this.dropped && !this.session.foreign()) {
        // The container alone: the API names the two it takes, and a codec suffix is neither.
        const container = type.split(';')[0];
        void this.save(new Blob(chunks, { type: container }));
      }
    });
    this.recorder = recorder;
    recorder.start();
  }

  /** Ends the recording or the import early; what was captured so far is the clip. */
  stop(): void {
    clearInterval(this.clock);
    this.clock = undefined;
    this.endImport?.();
    this.endImport = null;
    this.dropImport = null;
    if (this.recorder?.state === 'recording') {
      this.recorder.stop();
    }
    this.recorder = null;
  }

  start(): void {
    this.issue.set(null);
    const canvas = this.runtime.canvas();
    const state = this.runtime.state();
    if (!canvas || state !== 'running') {
      this.issue.set(state === 'paused' || state === 'halted' ? state : 'idle');
      return;
    }
    const type = this.recordableType();
    const clip = frameCanvas(this.doc);
    if (!type || typeof canvas.captureStream !== 'function' || !clip.context) {
      this.issue.set('unsupported');
      return;
    }
    const screen = { width: canvas.width, height: canvas.height };
    // The whole screen, copied for the picture the window is moved over.
    const whole = this.doc.createElement('canvas');
    whole.width = screen.width;
    whole.height = screen.height;
    const wholeContext = whole.getContext('2d');
    this.screen.set(screen);
    this.window.set(centredWindow(screen));
    const context = clip.context;
    let frame = 0;
    const draw = (): void => {
      const kept = this.window();
      context.imageSmoothingEnabled = !drawsCrisp(kept);
      context.drawImage(
        canvas,
        kept.x,
        kept.y,
        kept.width,
        kept.height,
        0,
        0,
        FRAME_WIDTH,
        FRAME_HEIGHT,
      );
      wholeContext?.drawImage(canvas, 0, 0);
      frame = requestAnimationFrame(draw);
    };
    draw();
    const preview = whole.captureStream(CLIP_FRAMES_PER_SECOND);
    this.encode(clip.canvas.captureStream(CLIP_FRAMES_PER_SECOND), type, () => {
      cancelAnimationFrame(frame);
      for (const track of preview.getTracks()) {
        track.stop();
      }
      this.stream.set(null);
      return true;
    });
    this.stream.set(preview);
    this.elapsed.set(0);
    this.phase.set('recording');
    const startedAt = performance.now();
    this.clock = setInterval(() => {
      const seconds = (performance.now() - startedAt) / 1000;
      this.elapsed.set(Math.min(CLIP_SECONDS, seconds));
      if (seconds >= CLIP_SECONDS) {
        this.stop();
      }
    }, 100);
  }

  /**
   * Frames a video brought in: plays it from `start`, muted and unseen, draws the window of each of
   * its frames onto the clip's canvas and records that, in real time, for {@link CLIP_SECONDS} at
   * most. A browser offers no way to cut and scale a video faster without an encoder of our own.
   * Answers once the clip is made, so the caller keeps the video's address alive until then.
   */
  async importVideo(
    url: string,
    window: FrameWindow,
    start: number,
    seconds: number,
  ): Promise<void> {
    this.issue.set(null);
    const type = this.recordableType();
    const clip = frameCanvas(this.doc);
    const video = this.doc.createElement('video');
    if (!type || !clip.context || !('requestVideoFrameCallback' in video)) {
      this.issue.set('unsupported');
      return;
    }
    const context = clip.context;
    context.imageSmoothingEnabled = !drawsCrisp(window);
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    this.phase.set('framing');
    const settled = (event: string): Promise<boolean> =>
      new Promise((resolve) => {
        video.addEventListener(
          event,
          () => {
            resolve(true);
          },
          { once: true },
        );
        video.addEventListener(
          'error',
          () => {
            resolve(false);
          },
          { once: true },
        );
      });
    const loaded = settled('loadedmetadata');
    video.src = url;
    let readable = await loaded;
    // A seek is only made once the video knows its length, and a seek to where it stands is none.
    if (readable && start > 0) {
      const sought = settled('seeked');
      video.currentTime = start;
      readable = await sought;
    }
    if (!readable) {
      this.phase.set('ready');
      this.issue.set('unreadable');
      return;
    }
    const end = Math.min(start + CLIP_SECONDS, seconds);
    let failed = false;
    let callback = 0;
    const next = (): void => {
      context.drawImage(
        video,
        window.x,
        window.y,
        window.width,
        window.height,
        0,
        0,
        FRAME_WIDTH,
        FRAME_HEIGHT,
      );
      this.framed.set({ done: Math.min(end, video.currentTime) - start, of: end - start });
      if (video.currentTime >= end) {
        this.stop();
        return;
      }
      callback = video.requestVideoFrameCallback(next);
    };
    next();
    let finished = (): void => undefined;
    const done = new Promise<void>((resolve) => {
      finished = resolve;
    });
    const stream = clip.canvas.captureStream(CLIP_FRAMES_PER_SECOND);
    this.encode(stream, type, () => {
      this.framed.set(null);
      this.stream.set(null);
      finished();
      return !failed;
    });
    this.stream.set(stream);
    const playing = new AbortController();
    this.endImport = () => {
      // Taking the video's source away below may itself raise an error, which is not the video's.
      playing.abort();
      video.cancelVideoFrameCallback(callback);
      video.pause();
      video.removeAttribute('src');
      video.load();
    };
    const drop = (issue: ClipIssue | null): void => {
      failed = true;
      this.stop();
      if (issue) {
        this.issue.set(issue);
      }
    };
    this.dropImport = () => {
      drop(null);
    };
    video.addEventListener(
      'ended',
      () => {
        this.stop();
      },
      { signal: playing.signal },
    );
    // A video whose frames stop decoding partway would otherwise leave the import running forever.
    video.addEventListener(
      'error',
      () => {
        drop('unreadable');
      },
      { signal: playing.signal },
    );
    try {
      await video.play();
    } catch {
      drop('unreadable');
    }
    await done;
  }

  /** Gives up framing a video brought in: nothing of it is sent. */
  cancelImport(): void {
    this.dropImport?.();
  }

  constructor() {
    effect(() => {
      const state = this.runtime.state();
      untracked(() => {
        if (state !== 'running' && this.phase() === 'recording') {
          this.stop();
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.dropped = true;
      this.stop();
    });
  }
}
