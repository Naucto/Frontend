import { canonicalKey } from './actions';
import type { InputSource } from './InputSource';
import type { InputState } from './InputState';

/**
 * The keyboard on the game canvas, which {@link PointerSource} focuses on a click. Keys are cleared
 * on blur so nothing sticks when the player tabs away. A key presses the actions the running game
 * plugs it into, for the first or the second player.
 *
 * The keyboard can always leave the canvas: Shift+Tab is never the game's, and Tab is the game's
 * only while it runs. Escape is no way out, since games pause on it.
 */
export class KeyboardSource implements InputSource {
  private detachFn: (() => void) | null = null;
  private readonly running: () => boolean;

  /** `running` says whether the game runs now: Tab is the game's only while it does. */
  constructor(opts: { running: () => boolean }) {
    this.running = opts.running;
  }

  attach(target: HTMLElement | null, state: InputState): void {
    this.detach();
    const onKeyDown = (event: KeyboardEvent): void => {
      // A keydown the browser makes up itself, as autofill does, carries no `key`.
      if (event.key === undefined) {
        return;
      }
      // Left to the browser, which moves focus on: the game neither sees it nor keeps it.
      if (event.key === 'Tab' && (event.shiftKey || !this.running())) {
        return;
      }
      // Only an element of its own takes the browser's keys from it; the window keeps them.
      if (target && !event.altKey && !event.ctrlKey && !event.metaKey) {
        event.preventDefault();
      }
      if (event.repeat) {
        return;
      }
      state.setKey(event.key, true);
      this.applyAction(state, event.key, true);
    };
    const onKeyUp = (event: KeyboardEvent): void => {
      if (event.key === undefined) {
        return;
      }
      state.setKey(event.key, false);
      this.applyAction(state, event.key, false);
    };
    const onBlur = (): void => {
      state.clearKeys();
      state.actions.keys.forEach((_keys, player) => {
        state.clearActions(player);
      });
    };
    const keys: EventTarget = target ?? window;
    keys.addEventListener('keydown', onKeyDown as EventListener);
    keys.addEventListener('keyup', onKeyUp as EventListener);
    keys.addEventListener('blur', onBlur);
    this.detachFn = () => {
      keys.removeEventListener('keydown', onKeyDown as EventListener);
      keys.removeEventListener('keyup', onKeyUp as EventListener);
      keys.removeEventListener('blur', onBlur);
      onBlur();
    };
  }

  detach(): void {
    this.detachFn?.();
    this.detachFn = null;
  }

  private applyAction(state: InputState, key: string, down: boolean): void {
    const pressed = canonicalKey(key);
    state.actions.keys.forEach((keys, player) => {
      const mask = keys.get(pressed);
      if (mask !== undefined) {
        state.press(player, mask, down);
      }
    });
  }
}
