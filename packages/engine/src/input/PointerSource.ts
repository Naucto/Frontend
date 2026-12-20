import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../game/keys';
import type { InputSource } from './InputSource';
import type { InputState } from './InputState';
import { pictureRect } from './picture';

/** The size of one wheel notch in each `deltaMode`: pixels, lines, pages. */
const NOTCH = [100, 3, 1] as const;

/**
 * The mouse on the game canvas: its position in screen pixels, its buttons, how far it moved, its
 * wheel, and the pointer lock a game asks for with `input.capture_mouse`. The canvas takes focus
 * on pointerdown, which hands it the keyboard.
 *
 * A browser grants the lock only in answer to a gesture, and not within a second of the player
 * leaving it with Escape. A refused request is kept, and the next click in the screen takes the
 * lock. A lock that ends without the game asking (Escape, another tab) drops the request, so the
 * game reads `mouse_captured()` false until it asks again.
 *
 * While the lock holds, the position stays where the pointer was when it was taken: the browser
 * hides the cursor and keeps it there, and only the movement goes on.
 */
export class PointerSource implements InputSource {
  private detachFn: (() => void) | null = null;
  private readonly logicalWidth: number;
  private readonly logicalHeight: number;
  private readonly running: () => boolean;

  /** `running` says whether the game runs now: the wheel is the game's only while it does. */
  constructor(opts: { logicalWidth?: number; logicalHeight?: number; running: () => boolean }) {
    this.logicalWidth = opts.logicalWidth ?? SCREEN_WIDTH;
    this.logicalHeight = opts.logicalHeight ?? SCREEN_HEIGHT;
    this.running = opts.running;
  }

  attach(target: HTMLElement | null, state: InputState): void {
    this.detach();
    // Without an element there is nothing to measure the mouse in, nor to lock it to.
    if (!target) {
      return;
    }
    const doc = target.ownerDocument;
    const locked = (): boolean => doc.pointerLockElement === target;
    // A failure lands in a rejected promise, or a throw where the browser has no pointer lock.
    const lock = (): void => {
      Promise.resolve()
        .then(() => target.requestPointerLock())
        .catch(() => undefined);
    };
    let holding = false;
    let lastX: number | null = null;
    let lastY: number | null = null;

    const onCaptureRequest = (wanted: boolean): void => {
      if (wanted && !locked()) {
        lock();
      } else if (!wanted && locked()) {
        doc.exitPointerLock();
      }
    };
    const onLockChange = (): void => {
      const now = locked();
      if (now === holding) {
        return;
      }
      holding = now;
      lastX = null;
      lastY = null;
      state.setMouseCaptured(now);
      if (!now) {
        state.captureMouse(false);
      }
    };
    const onPointerDown = (event: PointerEvent): void => {
      target.focus({ preventScroll: true });
      if (state.mouseCaptureWanted && !locked()) {
        lock();
      }
      onPointerMove(event);
    };
    const onPointerMove = (event: PointerEvent): void => {
      // Movement is scaled by the picture, not its box: a pixel of the game is as wide either way.
      const rect = pictureRect(
        target.getBoundingClientRect(),
        this.logicalWidth,
        this.logicalHeight,
      );
      if (locked()) {
        state.setMouseButtons(event.buttons);
        if (rect.width > 0 && rect.height > 0) {
          state.moveMouse(
            (event.movementX / rect.width) * this.logicalWidth,
            (event.movementY / rect.height) * this.logicalHeight,
          );
        }
        return;
      }
      if (lastX !== null && lastY !== null && rect.width > 0 && rect.height > 0) {
        state.moveMouse(
          ((event.clientX - lastX) / rect.width) * this.logicalWidth,
          ((event.clientY - lastY) / rect.height) * this.logicalHeight,
        );
      }
      lastX = event.clientX;
      lastY = event.clientY;
      this.updateMouse(target, state, event);
    };
    const onPointerLeave = (): void => {
      if (locked()) {
        return;
      }
      lastX = null;
      lastY = null;
      state.setMouse(null, null, 0);
    };
    // Taken once the player has clicked into the running game, as the keys are: before that, the
    // wheel scrolls the page the screen sits in.
    const onWheel = (event: WheelEvent): void => {
      if (!this.running() || (doc.activeElement !== target && !locked())) {
        return;
      }
      event.preventDefault();
      // A wheel notch is 53 to 120 pixels depending on the system, a touchpad sends many small
      // movements: a notch counts as one step, small movements add up to one.
      const notch = NOTCH[event.deltaMode] ?? 1;
      const size = Math.abs(event.deltaY);
      const steps =
        size >= notch / 2
          ? Math.max(1, Math.round(size / notch)) * Math.sign(event.deltaY)
          : event.deltaY / notch;
      state.scrollMouse(-steps);
    };
    const unsubscribe = state.onCaptureRequest(onCaptureRequest);
    doc.addEventListener('pointerlockchange', onLockChange);
    target.addEventListener('pointerdown', onPointerDown);
    target.addEventListener('pointermove', onPointerMove);
    target.addEventListener('pointerup', onPointerMove);
    target.addEventListener('pointerleave', onPointerLeave);
    target.addEventListener('wheel', onWheel, { passive: false });
    target.addEventListener('contextmenu', preventDefault);
    if (state.mouseCaptureWanted) {
      lock();
    }

    this.detachFn = () => {
      unsubscribe();
      doc.removeEventListener('pointerlockchange', onLockChange);
      target.removeEventListener('pointerdown', onPointerDown);
      target.removeEventListener('pointermove', onPointerMove);
      target.removeEventListener('pointerup', onPointerMove);
      target.removeEventListener('pointerleave', onPointerLeave);
      target.removeEventListener('wheel', onWheel);
      target.removeEventListener('contextmenu', preventDefault);
      if (locked()) {
        doc.exitPointerLock();
      }
      state.setMouseCaptured(false);
    };
  }

  detach(): void {
    this.detachFn?.();
    this.detachFn = null;
  }

  /**
   * The target shows the picture under `object-fit: contain`, so a box that is not of the
   * picture's proportions holds bars, and a pointer over them is over no pixel.
   */
  private updateMouse(target: HTMLElement, state: InputState, event: PointerEvent): void {
    const rect = pictureRect(target.getBoundingClientRect(), this.logicalWidth, this.logicalHeight);
    if (rect.width === 0 || rect.height === 0) {
      return;
    }
    const x = Math.floor(((event.clientX - rect.left) / rect.width) * this.logicalWidth);
    const y = Math.floor(((event.clientY - rect.top) / rect.height) * this.logicalHeight);
    const inside = x >= 0 && x < this.logicalWidth && y >= 0 && y < this.logicalHeight;
    state.setMouse(inside ? x : null, inside ? y : null, event.buttons);
  }
}

const preventDefault = (event: Event): void => {
  event.preventDefault();
};
