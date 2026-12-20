import {
  ChangeDetectionStrategy,
  Component,
  effect,
  type ElementRef,
  input,
  output,
  viewChildren,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonDirective, IconComponent, MediaFrameComponent, TooltipDirective } from '@naucto/ui';

import type { HubGame } from '../../shared/hub/hub-game';

/**
 * The clip of the game the landing's carousel has in front, large, in the kit's media frame: it
 * plays silently once through, over the cover it starts from, and dithers into the next game's
 * when the carousel turns. A game without a clip shows its cover, and one with neither the frame's
 * empty state. Where motion stays still the clip is not even loaded until its Play is pressed.
 *
 * The clip after it is loaded beside it, unseen, so the turn does not wait for the network.
 */
@Component({
  selector: 'nc-hero-clip',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    IconComponent,
    MediaFrameComponent,
    TooltipDirective,
  ],
  templateUrl: './hero-clip.component.html',
  host: { class: 'block min-w-0' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class HeroClipComponent {
  readonly game = input.required<HubGame>();
  /** The clip of the game that comes next, to load ahead. */
  readonly next = input<string | null>(null);
  readonly playing = input(true);
  /** Whether the clip starts over at its end rather than saying it `finished`. */
  readonly loop = input(false);
  /** Motion stays still: the clip is there only while it plays. */
  readonly still = input(false);
  readonly toggled = output<boolean>();
  readonly finished = output();
  /** The clip could not be played; the cover stands for it. */
  readonly failed = output<string>();

  private readonly videos = viewChildren<ElementRef<HTMLVideoElement>>('video');

  constructor() {
    effect(() => {
      const id = this.game().id;
      // The clip leaving under the dither has no say: only the one in front plays.
      const video = this.videos().find((ref) => ref.nativeElement.dataset.game === id);
      if (!video) {
        return;
      }
      if (this.playing()) {
        // A browser that refuses to play it (no autoplay, a power saver) leaves the cover, and the
        // carousel turns on its own time as for a game without a clip. A play cut short by a pause
        // or by the clip leaving is no refusal.
        video.nativeElement.play().catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'NotAllowedError') {
            this.failed.emit(id);
          }
        });
      } else {
        video.nativeElement.pause();
      }
    });
  }
}
