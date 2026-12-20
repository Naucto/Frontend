import {
  DestroyRef,
  effect,
  ElementRef,
  inject,
  type Signal,
  signal,
  untracked,
} from '@angular/core';

import type { RuntimeHostService } from '../game-screen/runtime-host.service';

interface OnScreen {
  /** Some part of the widget is on screen. */
  readonly visible: Signal<boolean>;
  /** A game reloaded while the widget is away runs again unseen: this pauses it as if it hid. */
  keepHidden(runtime: RuntimeHostService): void;
  /** A game mounted after the first sight, which is Reset's, starts as the first one did. */
  mounted(runtime: RuntimeHostService): void;
}

/**
 * Plays a widget's games the first time it is seen if `autoplay`, pauses them while it is scrolled
 * away and goes on when it is back, with those the pause was its own: a page of several examples
 * runs the one being read, not every one it holds.
 */
export function injectOnScreen(
  runtimes: () => readonly RuntimeHostService[],
  autoplay: () => boolean,
): OnScreen {
  const visible = signal(false);
  const pausedByHiding = new Set<RuntimeHostService>();
  const observer =
    typeof IntersectionObserver === 'undefined'
      ? null
      : new IntersectionObserver(([entry]) => {
          visible.set(entry?.isIntersecting ?? false);
        });
  if (observer) {
    observer.observe(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
    });
  } else {
    visible.set(true);
  }
  let seen = false;
  effect(() => {
    const shown = visible();
    untracked(() => {
      if (!shown) {
        for (const runtime of runtimes()) {
          if (runtime.state() === 'running') {
            runtime.pause();
            pausedByHiding.add(runtime);
          }
        }
        return;
      }
      if (!seen) {
        seen = true;
        if (autoplay()) {
          for (const runtime of runtimes()) {
            if (runtime.state() === 'idle') {
              runtime.play();
            }
          }
        }
        return;
      }
      for (const runtime of pausedByHiding) {
        runtime.resume();
      }
      pausedByHiding.clear();
    });
  });
  return {
    visible: visible.asReadonly(),
    keepHidden: (runtime) => {
      if (!untracked(visible) && runtime.state() === 'running') {
        runtime.pause();
        pausedByHiding.add(runtime);
      }
    },
    mounted: (runtime) => {
      if (autoplay() && untracked(visible)) {
        runtime.play();
      }
    },
  };
}
