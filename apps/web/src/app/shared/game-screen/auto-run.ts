import { effect, type Signal, untracked } from '@angular/core';
import type * as Y from 'yjs';

import type { RuntimeHostService } from './runtime-host.service';

/** Long enough that a game is not restarted between two keystrokes of one word. */
const RELOAD_DELAY_MS = 400;

/**
 * Runs the code as it is written: while `enabled`, a change to `files` reloads the game once the
 * typing pauses, and switching `enabled` on plays it. `afterReload` lets the caller act on the
 * runtime it just reloaded, which is where a screen that may be hidden pauses it again.
 */
export function injectAutoRun(
  files: () => Y.Map<Y.Map<unknown>>,
  runtime: () => RuntimeHostService | undefined,
  enabled: Signal<boolean>,
  afterReload?: (reloaded: RuntimeHostService) => void,
): void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onChange = (): void => {
    if (!enabled()) {
      return;
    }
    if (timer) {
      clearTimeout(timer);
    }
    timer = setTimeout(() => {
      timer = null;
      const host = runtime();
      if (!host) {
        return;
      }
      host.reload();
      afterReload?.(host);
    }, RELOAD_DELAY_MS);
  };
  // The debounce holds the runtime and through it the document: a keystroke just before the
  // caller goes, or before it changes games, must not keep them alive for the length of the delay.
  effect((onCleanup) => {
    const map = files();
    map.observeDeep(onChange);
    onCleanup(() => {
      map.unobserveDeep(onChange);
      if (timer) {
        clearTimeout(timer);
      }
      timer = null;
    });
  });
  // Reading the signal for the first time is the initial state, not somebody asking for
  // anything: treating it as a request would boot the game on entry.
  let settled = false;
  effect(() => {
    const on = enabled();
    untracked(() => {
      if (!settled) {
        settled = true;
        return;
      }
      if (on) {
        runtime()?.play();
      }
    });
  });
}
