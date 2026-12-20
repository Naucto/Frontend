import { SCREEN_HEIGHT, SCREEN_WIDTH } from '../game/keys';
import type { InputSource } from './InputSource';
import type { InputState } from './InputState';
import { type PageRect, pictureRect } from './picture';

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
 * While the lock holds, the position stays where the pointer was when it was taken, or at the
 * centre of the screen if it was off it: the browser hides the cursor and keeps it there, and only
 * the movement goes on. Only a running game takes the lock, and the movement it reads is the one
 * made while it ran.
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

  /**
   * A distance on the page, in CSS pixels, as screen pixels, `rect` being the picture the canvas
   * draws (`pictureRect`). The one place it stands for the screen, for the position and both
   * movements alike.
   */
  private toScreen(rect: PageRect, dx: number, dy: number): [number, number] {
    return [(dx / rect.width) * this.logicalWidth, (dy / rect.height) * this.logicalHeight];
  }

  /** A pointer over the bars of a box of other proportions than the picture is over no pixel. */
  private updateMouse(rect: PageRect, state: InputState, event: PointerEvent): void {
    if (rect.width === 0 || rect.height === 0) {
      return;
    }
    const [screenX, screenY] = this.toScreen(
      rect,
      event.clientX - rect.left,
      event.clientY - rect.top,
    );
    const x = Math.floor(screenX);
    const y = Math.floor(screenY);
    const inside = x >= 0 && x < this.logicalWidth && y >= 0 && y < this.logicalHeight;
    state.setMouse(inside ? x : null, inside ? y : null, event.buttons);
  }

  attach(target: HTMLElement | null, state: InputState): void {
    this.detach();
    // Without an element there is nothing to measure the mouse in, nor to lock it to.
    if (!target) {
      return;
    }
    const doc = target.ownerDocument;
    const locked = (): boolean => doc.pointerLockElement === target;
    // Only a running game takes the pointer: a paused one, or one reloaded paused by the editor,
    // waits for the first click once it runs.
    const mayLock = (): boolean => state.mouseCaptureWanted && this.running() && !locked();
    // Asked again once the call is made, since the request may have been dropped in between. A
    // failure lands in a rejected promise, or a throw where the browser has no pointer lock.
    const lock = (): void => {
      Promise.resolve()
        .then(() => (mayLock() ? target.requestPointerLock() : undefined))
        .catch(() => undefined);
    };
    let holding = false;
    let lastX: number | null = null;
    let lastY: number | null = null;

    const onCaptureRequest = (wanted: boolean): void => {
      if (wanted && mayLock()) {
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
      // Granted late, after the game let go of it or stopped running (paused, halted, ended).
      if (now && (!state.mouseCaptureWanted || !this.running())) {
        doc.exitPointerLock();
        return;
      }
      holding = now;
      lastX = null;
      lastY = null;
      if (now) {
        state.setMouseIfAway(Math.floor(this.logicalWidth / 2), Math.floor(this.logicalHeight / 2));
      }
      state.setMouseCaptured(now);
      if (!now) {
        state.captureMouse(false);
      }
    };
    // A movement made while the game does not run is not handed to it as one jump when it does.
    const onPointerMove = (event: PointerEvent): void => {
      // The canvas shows the picture under `object-fit: contain`, so its box may hold bars.
      const rect = pictureRect(
        target.getBoundingClientRect(),
        this.logicalWidth,
        this.logicalHeight,
      );
      const measurable = rect.width > 0 && rect.height > 0;
      if (locked()) {
        state.setMouseButtons(event.buttons);
        if (measurable && this.running()) {
          state.moveMouse(...this.toScreen(rect, event.movementX, event.movementY));
        }
        return;
      }
      if (lastX !== null && lastY !== null && measurable && this.running()) {
        state.moveMouse(...this.toScreen(rect, event.clientX - lastX, event.clientY - lastY));
      }
      lastX = event.clientX;
      lastY = event.clientY;
      this.updateMouse(rect, state, event);
    };
    const onPointerDown = (event: PointerEvent): void => {
      target.focus({ preventScroll: true });
      if (mayLock()) {
        lock();
      }
      onPointerMove(event);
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
    if (mayLock()) {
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
}

const preventDefault = (event: Event): void => {
  event.preventDefault();
};
