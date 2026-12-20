import { MAX_PLAYERS } from './actions';
import { type ActionTable, NO_ACTIONS } from './ActionTable';

/**
 * Snapshot of all inputs for one fixed step. Sources write into `next`; the
 * engine calls `commit()` at the top of every step so the game sees a stable
 * frame and pressed/released edges are per step, not per event.
 *
 * An action is one bit of a player's mask, at the place the game's {@link ActionTable} gives it.
 *
 * Buttons come in on two lanes that only meet at `commit()`: event sources (keyboard, touch)
 * flip bits as they happen, and polled sources (gamepad) rewrite their whole mask every step.
 * Kept apart, a pad's poll cannot erase a key that is still down, and a key's release cannot
 * clear a pad's bit.
 */
export class InputState {
  readonly buttons = new Uint32Array(MAX_PLAYERS);
  readonly prevButtons = new Uint32Array(MAX_PLAYERS);
  private readonly nextButtons = new Uint32Array(MAX_PLAYERS);
  private readonly polledButtons = new Uint32Array(MAX_PLAYERS);
  private table: ActionTable = NO_ACTIONS;

  readonly keys = new Set<string>();
  readonly prevKeys = new Set<string>();
  private readonly nextKeys = new Set<string>();

  mouseX: number | null = null;
  mouseY: number | null = null;
  mouseButtons = 0;
  prevMouseButtons = 0;
  private nextMouseX: number | null = null;
  private nextMouseY: number | null = null;
  private nextMouseButtons = 0;
  /**
   * The buttons that went down since the last commit, and where: a click let go within the same
   * step (a tap on a touchpad, a test's click) still reads as held for that step, at the place it
   * was pressed, and as released on the next.
   */
  private latchedMouseButtons = 0;
  private pressX: number | null = null;
  private pressY: number | null = null;

  /** Whole screen pixels the mouse moved by during the last step; fractions carry to the next. */
  mouseDX = 0;
  mouseDY = 0;
  /** Whole wheel steps of the last step, up positive; part of a step carries to the next. */
  mouseWheel = 0;
  private pendingDX = 0;
  private pendingDY = 0;
  private pendingWheel = 0;

  /** Whether the screen held the pointer at the top of this step. */
  mouseCaptured = false;
  private nextMouseCaptured = false;
  private captureWanted = false;
  private readonly captureListeners = new Set<(wanted: boolean) => void>();

  connectedPlayers = 1;

  /** The running game's actions, which the sources read to turn a key or a control into bits. */
  get actions(): ActionTable {
    return this.table;
  }

  /** Whatever is held is let go, since a bit no longer stands for the action it did. */
  setActions(table: ActionTable): void {
    this.table = table;
    this.buttons.fill(0);
    this.prevButtons.fill(0);
    this.nextButtons.fill(0);
    this.polledButtons.fill(0);
  }

  /**
   * Whether the pointer is asked to be held by the screen: set by the game, cleared by the game,
   * by the engine when a run pauses or ends, and by the source when the lock ends on its own.
   */
  get mouseCaptureWanted(): boolean {
    return this.captureWanted;
  }

  /**
   * Asks for the pointer to be held by the screen, or let go, and tells the listeners when that
   * changes. The source that owns the screen takes or ends the lock.
   */
  captureMouse(wanted: boolean): void {
    if (wanted === this.captureWanted) {
      return;
    }
    this.captureWanted = wanted;
    for (const listener of this.captureListeners) {
      listener(wanted);
    }
  }

  /** Calls `listener` on every change of the request, until the function it returns is called. */
  onCaptureRequest(listener: (wanted: boolean) => void): () => void {
    this.captureListeners.add(listener);
    return () => {
      this.captureListeners.delete(listener);
    };
  }

  /**
   * Forgets what is held so a new run sees fresh press edges, and lets the pointer go;
   * `connectedPlayers` counts plugged pads and is kept.
   */
  reset(): void {
    this.buttons.fill(0);
    this.prevButtons.fill(0);
    this.nextButtons.fill(0);
    this.polledButtons.fill(0);
    this.keys.clear();
    this.prevKeys.clear();
    this.nextKeys.clear();
    this.mouseX = null;
    this.mouseY = null;
    this.mouseButtons = 0;
    this.prevMouseButtons = 0;
    this.nextMouseX = null;
    this.nextMouseY = null;
    this.nextMouseButtons = 0;
    this.latchedMouseButtons = 0;
    this.mouseDX = 0;
    this.mouseDY = 0;
    this.mouseWheel = 0;
    this.pendingDX = 0;
    this.pendingDY = 0;
    this.pendingWheel = 0;
    this.mouseCaptured = false;
    this.captureMouse(false);
  }

  // ---- written by sources ---------------------------------------------------

  setKey(key: string, down: boolean): void {
    if (down) {
      this.nextKeys.add(key);
    } else {
      this.nextKeys.delete(key);
    }
  }

  clearKeys(): void {
    this.nextKeys.clear();
  }

  /** Sets or lifts the bits of `mask` for an event source: a key going down, a thumb leaving. */
  press(player: number, mask: number, down: boolean): void {
    if (player < 0 || player >= MAX_PLAYERS) {
      return;
    }
    if (down) {
      this.nextButtons[player] = (this.nextButtons[player] ?? 0) | mask;
    } else {
      this.nextButtons[player] = (this.nextButtons[player] ?? 0) & ~mask;
    }
  }

  clearActions(player: number): void {
    if (player >= 0 && player < MAX_PLAYERS) {
      this.nextButtons[player] = 0;
    }
  }

  /** Replace a polled source's whole mask for a player; it holds until the next poll. */
  setPolled(player: number, mask: number): void {
    if (player >= 0 && player < MAX_PLAYERS) {
      this.polledButtons[player] = mask;
    }
  }

  setMouse(x: number | null, y: number | null, buttons: number): void {
    this.nextMouseX = x;
    this.nextMouseY = y;
    this.setMouseButtons(buttons);
  }

  /** The buttons alone, for a pointer held by the screen, whose position no longer moves. */
  setMouseButtons(buttons: number): void {
    const wentDown = buttons & ~this.nextMouseButtons;
    if (wentDown) {
      this.latchedMouseButtons |= wentDown;
      this.pressX = this.nextMouseX;
      this.pressY = this.nextMouseY;
    }
    this.nextMouseButtons = buttons;
  }

  /** Puts the pointer at `x`, `y` unless it is already over the screen. */
  setMouseIfAway(x: number, y: number): void {
    if (this.nextMouseX === null) {
      this.nextMouseX = x;
      this.nextMouseY = y;
    }
  }

  /** Adds a movement, in screen pixels that may be fractions. */
  moveMouse(dx: number, dy: number): void {
    this.pendingDX += dx;
    this.pendingDY += dy;
  }

  /** Adds wheel steps, up positive, which may be fractions of a step. */
  scrollMouse(steps: number): void {
    this.pendingWheel += steps;
  }

  setMouseCaptured(captured: boolean): void {
    this.nextMouseCaptured = captured;
  }

  // ---- engine ---------------------------------------------------------------

  /** Promote pending inputs to the current step. */
  commit(): void {
    this.prevButtons.set(this.buttons);
    for (let player = 0; player < MAX_PLAYERS; player++) {
      this.buttons[player] = (this.nextButtons[player] ?? 0) | (this.polledButtons[player] ?? 0);
    }
    this.prevKeys.clear();
    for (const key of this.keys) {
      this.prevKeys.add(key);
    }
    this.keys.clear();
    for (const key of this.nextKeys) {
      this.keys.add(key);
    }
    this.prevMouseButtons = this.mouseButtons;
    this.mouseButtons = this.nextMouseButtons | this.latchedMouseButtons;
    this.mouseX = this.nextMouseX;
    this.mouseY = this.nextMouseY;
    if (this.latchedMouseButtons !== 0 && this.mouseX === null) {
      this.mouseX = this.pressX;
      this.mouseY = this.pressY;
    }
    this.latchedMouseButtons = 0;
    // A button reads as held only where the game can place it: a game reads the position of a
    // click, and a nil there would fail it.
    if (this.mouseX === null) {
      this.mouseButtons = 0;
    }
    this.mouseDX = Math.trunc(this.pendingDX);
    this.mouseDY = Math.trunc(this.pendingDY);
    this.mouseWheel = Math.trunc(this.pendingWheel);
    this.pendingDX -= this.mouseDX;
    this.pendingDY -= this.mouseDY;
    this.pendingWheel -= this.mouseWheel;
    this.mouseCaptured = this.nextMouseCaptured;
  }

  // ---- queries --------------------------------------------------------------

  /** An action by the name the game gives it; a name the game does not have is never held. */
  btn(action: string, player = 0): boolean {
    return ((this.buttons[player] ?? 0) & (this.table.bits.get(action) ?? 0)) !== 0;
  }
  btnp(action: string, player = 0): boolean {
    const bit = this.table.bits.get(action) ?? 0;
    return (
      ((this.buttons[player] ?? 0) & bit) !== 0 && ((this.prevButtons[player] ?? 0) & bit) === 0
    );
  }
  btnr(action: string, player = 0): boolean {
    const bit = this.table.bits.get(action) ?? 0;
    return (
      ((this.buttons[player] ?? 0) & bit) === 0 && ((this.prevButtons[player] ?? 0) & bit) !== 0
    );
  }
  keyPressed(key: string): boolean {
    return this.keys.has(key);
  }
  keyDown(key: string): boolean {
    return this.keys.has(key) && !this.prevKeys.has(key);
  }
  mousePressed(button = 0): boolean {
    return (this.mouseButtons & (1 << button)) !== 0;
  }
  mouseDown(button = 0): boolean {
    return (
      (this.mouseButtons & (1 << button)) !== 0 && (this.prevMouseButtons & (1 << button)) === 0
    );
  }
  mouseUp(button = 0): boolean {
    return (
      (this.mouseButtons & (1 << button)) === 0 && (this.prevMouseButtons & (1 << button)) !== 0
    );
  }
}
