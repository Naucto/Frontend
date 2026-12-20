// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ActionDraft } from './actions';
import { GamepadSource } from './GamepadSource';
import { InputState } from './InputState';
import { KeyboardSource } from './KeyboardSource';
import { pictureRect } from './picture';
import { PointerSource } from './PointerSource';
import { INPUT_PRESETS } from './presets';
import { tableOf } from './test-table';
import { TouchSource } from './TouchSource';

const stateOf = (drafts?: readonly ActionDraft[]): InputState => {
  const state = new InputState();
  state.setActions(tableOf(drafts));

  return state;
};

const key = (type: 'keydown' | 'keyup', name: string): void => {
  window.dispatchEvent(new KeyboardEvent(type, { key: name }));
};

const padWith = (buttons: number[], axes: number[] = [0, 0, 0, 0]): Gamepad =>
  ({
    buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: buttons.includes(i) })),
    axes,
  }) as unknown as Gamepad;

describe('KeyboardSource', () => {
  const source = new KeyboardSource({ running: () => true });
  afterEach(() => {
    source.detach();
  });

  it('presses the actions the game plugs a key into, for the player it is plugged for', () => {
    const state = stateOf(INPUT_PRESETS['two-players']);
    source.attach(null, state);

    key('keydown', 'd');
    key('keydown', 'ArrowLeft');
    state.commit();
    expect([state.btn('right', 0), state.btn('right', 1)]).toEqual([true, false]);
    expect([state.btn('left', 0), state.btn('left', 1)]).toEqual([false, true]);

    key('keyup', 'd');
    state.commit();
    expect(state.btnr('right', 0)).toBe(true);
    expect(state.btn('left', 1)).toBe(true);
  });

  it('takes a letter whatever its case, and still reports the raw key as typed', () => {
    const state = stateOf();
    source.attach(null, state);

    key('keydown', 'A');
    state.commit();
    expect(state.btn('left')).toBe(true);
    expect([state.keyPressed('A'), state.keyPressed('a')]).toEqual([true, false]);

    key('keyup', 'a');
    state.commit();
    expect(state.btn('left')).toBe(false);
  });

  it('presses nothing for a key no action holds, or for an action the game dropped', () => {
    const state = stateOf();
    source.attach(null, state);
    key('keydown', 'F9');
    state.commit();
    expect(INPUT_PRESETS.classic.some((draft) => state.btn(draft.name))).toBe(false);

    state.setActions(tableOf(INPUT_PRESETS.platformer));
    key('keydown', ' ');
    key('keydown', 'ArrowLeft');
    state.commit();
    expect([state.btn('jump'), state.btn('move_left'), state.btn('a'), state.btn('left')]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it('passes over a keydown with no key, which autofill sends, and goes on reading the next', () => {
    const state = stateOf();
    source.attach(null, state);
    const failed = vi.fn();
    window.addEventListener('error', failed);

    window.dispatchEvent(new Event('keydown'));
    window.dispatchEvent(new Event('keyup'));
    key('keydown', 'ArrowLeft');
    window.removeEventListener('error', failed);
    state.commit();

    expect(failed).not.toHaveBeenCalled();
    expect(state.btn('left')).toBe(true);
  });

  it('lets everything go when the window loses focus', () => {
    const state = stateOf();
    source.attach(null, state);
    key('keydown', 'ArrowUp');
    key('keydown', 'k');
    state.commit();
    expect([state.btn('up', 0), state.btn('down', 1)]).toEqual([true, true]);

    window.dispatchEvent(new Event('blur'));
    state.commit();
    expect([state.btn('up', 0), state.btn('down', 1)]).toEqual([false, false]);
  });

  it('keeps Tab for a running game, and always lets Shift+Tab leave the canvas', () => {
    let running = true;
    const keyboard = new KeyboardSource({ running: () => running });
    const target = document.createElement('canvas');
    const state = stateOf();
    keyboard.attach(target, state);
    const press = (shiftKey: boolean): boolean => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(press(false)).toBe(true);
    state.commit();
    expect(state.keyPressed('Tab')).toBe(true);
    expect(press(true)).toBe(false);

    running = false;
    target.dispatchEvent(new KeyboardEvent('keyup', { key: 'Tab' }));
    expect(press(false)).toBe(false);
    state.commit();
    expect(state.keyPressed('Tab')).toBe(false);
    keyboard.detach();
  });
});

describe('PointerSource', () => {
  const flush = (): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, 0);
    });

  /**
   * A canvas of 640×360 at the corner of the page, so a screen pixel is two CSS pixels, and a
   * pointer lock the browser grants or refuses as `grant` says, or grants when `later` is called.
   */
  function screen(running: () => boolean = () => true): {
    target: HTMLCanvasElement;
    state: InputState;
    source: PointerSource;
    lock: { grant: boolean | 'later'; requests: number; leave: () => void; later: () => void };
  } {
    const target = document.createElement('canvas');
    target.tabIndex = 0;
    document.body.append(target);
    target.getBoundingClientRect = () => new DOMRect(0, 0, 640, 360);
    let held: Element | null = null;
    const changed = (): void => {
      document.dispatchEvent(new Event('pointerlockchange'));
    };
    const take = (): void => {
      held = target;
      changed();
    };
    const lock = {
      grant: true as boolean | 'later',
      later: (): void => undefined,
      requests: 0,
      leave: (): void => {
        held = null;
        changed();
      },
    };
    Object.defineProperty(document, 'pointerLockElement', {
      configurable: true,
      get: () => held,
    });
    document.exitPointerLock = lock.leave;
    target.requestPointerLock = (): Promise<void> => {
      lock.requests++;
      if (!lock.grant) {
        return Promise.reject(new Error('refused'));
      }
      if (lock.grant === 'later') {
        lock.later = take;
        return Promise.resolve();
      }
      take();
      return Promise.resolve();
    };
    const state = stateOf();
    const source = new PointerSource({ running });
    source.attach(target, state);

    return { target, state, source, lock };
  }

  const pointer = (
    target: HTMLElement,
    type: string,
    init: { x?: number; y?: number; dx?: number; dy?: number; buttons?: number } = {},
  ): void => {
    target.dispatchEvent(
      new PointerEvent(type, {
        clientX: init.x ?? 0,
        clientY: init.y ?? 0,
        movementX: init.dx ?? 0,
        movementY: init.dy ?? 0,
        buttons: init.buttons ?? 0,
      }),
    );
  };

  afterEach(() => {
    Reflect.deleteProperty(document, 'pointerLockElement');
    document.body.replaceChildren();
  });

  it('reads the position, and the movement in screen pixels whether captured or not', async () => {
    const { target, state, source, lock } = screen();
    pointer(target, 'pointermove', { x: 20, y: 36 });
    pointer(target, 'pointermove', { x: 30, y: 72 });
    state.commit();
    expect([state.mouseX, state.mouseY, state.mouseDX, state.mouseDY]).toEqual([15, 36, 5, 18]);

    state.captureMouse(true);
    await flush();
    pointer(target, 'pointermove', { x: 30, y: 72, dx: 8, dy: -4, buttons: 1 });
    state.commit();
    expect(lock.requests).toBe(1);
    expect(state.mouseCaptured).toBe(true);
    expect([state.mouseX, state.mouseY, state.mouseDX, state.mouseDY]).toEqual([15, 36, 4, -2]);
    expect(state.mouseDown(0)).toBe(true);
    source.detach();
  });

  it('takes a refused lock on the next click, and drops the request when the player leaves it', async () => {
    const { target, state, source, lock } = screen();
    lock.grant = false;
    state.captureMouse(true);
    await flush();
    state.commit();
    expect([state.mouseCaptured, state.mouseCaptureWanted]).toEqual([false, true]);

    lock.grant = true;
    pointer(target, 'pointerdown', { x: 4, y: 4, buttons: 1 });
    await flush();
    state.commit();
    expect([lock.requests, state.mouseCaptured]).toEqual([2, true]);

    // Escape: the browser ends the lock on its own.
    lock.leave();
    state.commit();
    expect([state.mouseCaptured, state.mouseCaptureWanted]).toEqual([false, false]);
    pointer(target, 'pointerdown', { x: 4, y: 4, buttons: 1 });
    await flush();
    expect(lock.requests).toBe(2);
    source.detach();
  });

  it('lets the pointer go when the game stops asking, and when detached', async () => {
    const { state, source, lock } = screen();
    state.captureMouse(true);
    await flush();
    state.captureMouse(false);
    state.commit();
    expect(state.mouseCaptured).toBe(false);

    state.captureMouse(true);
    await flush();
    source.detach();
    state.commit();
    expect([lock.requests, state.mouseCaptured, document.pointerLockElement]).toEqual([
      2,
      false,
      null,
    ]);
  });

  it('hands a game no movement made while it did not run', () => {
    let running = false;
    const { target, state, source } = screen(() => running);
    pointer(target, 'pointermove', { x: 20, y: 36 });
    pointer(target, 'pointermove', { x: 80, y: 36 });
    running = true;
    state.commit();
    expect([state.mouseX, state.mouseDX]).toEqual([40, 0]);

    pointer(target, 'pointermove', { x: 90, y: 36 });
    state.commit();
    expect([state.mouseX, state.mouseDX]).toEqual([45, 5]);
    source.detach();
  });

  it('takes the pointer for a running game only, on the first click once it runs', async () => {
    let running = false;
    const { target, state, source, lock } = screen(() => running);
    state.captureMouse(true);
    pointer(target, 'pointerdown', { x: 4, y: 4, buttons: 1 });
    await flush();
    expect(lock.requests).toBe(0);

    running = true;
    pointer(target, 'pointerdown', { x: 4, y: 4, buttons: 1 });
    await flush();
    state.commit();
    expect([lock.requests, state.mouseCaptured]).toEqual([1, true]);
    source.detach();
  });

  it('gives back a lock granted after the game let go of it', async () => {
    const { state, source, lock } = screen();
    state.captureMouse(true);
    state.captureMouse(false);
    await flush();
    expect(lock.requests).toBe(0);

    lock.grant = 'later';
    state.captureMouse(true);
    await flush();
    // The game halts in the step it asked in; the browser answers after.
    state.captureMouse(false);
    lock.later();
    state.commit();
    expect([lock.requests, state.mouseCaptured, document.pointerLockElement]).toEqual([
      1,
      false,
      null,
    ]);
    source.detach();
  });

  it('puts a pointer captured off the screen at its centre', async () => {
    const { state, source } = screen();
    state.captureMouse(true);
    await flush();
    state.commit();
    expect([state.mouseCaptured, state.mouseX, state.mouseY]).toEqual([true, 160, 90]);
    source.detach();
  });

  it('takes the wheel once the running game was clicked into, a notch a step', () => {
    let running = true;
    const { target, state, source } = screen(() => running);
    const wheel = (deltaY: number): boolean => {
      const event = new WheelEvent('wheel', { deltaY, deltaMode: 0, cancelable: true });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };

    expect(wheel(100)).toBe(false);
    state.commit();
    expect(state.mouseWheel).toBe(0);

    target.focus();
    expect([wheel(100), wheel(-53)]).toEqual([true, true]);
    state.commit();
    expect(state.mouseWheel).toBe(0);
    wheel(120);
    state.commit();
    expect(state.mouseWheel).toBe(-1);
    for (let i = 0; i < 5; i++) {
      wheel(-20);
    }
    state.commit();
    expect(state.mouseWheel).toBe(1);

    running = false;
    expect(wheel(100)).toBe(false);
    source.detach();
  });
});

describe('GamepadSource', () => {
  it('reads every control of the standard mapping an action is plugged into', () => {
    const state = stateOf([
      { name: 'strafe', label: '', description: '', inputs: [{ kind: 'pad', control: 'lb' }] },
      { name: 'aim', label: '', description: '', inputs: [{ kind: 'pad', control: 'rb' }] },
      { name: 'map', label: '', description: '', inputs: [{ kind: 'pad', control: 'select' }] },
      { name: 'menu', label: '', description: '', inputs: [{ kind: 'pad', control: 'start' }] },
      { name: 'climb', label: '', description: '', inputs: [{ kind: 'pad', control: 'stick-up' }] },
      { name: 'duck', label: '', description: '', inputs: [{ kind: 'pad', control: 'dpad-down' }] },
    ]);
    let pad = padWith([4, 8], [0, -0.8]);
    const source = new GamepadSource({ getGamepads: () => [pad] });

    source.poll(state);
    state.commit();
    expect(
      ['strafe', 'aim', 'map', 'menu', 'climb', 'duck'].map((name) => state.btn(name)),
    ).toEqual([true, false, true, false, true, false]);

    pad = padWith([5, 9, 13], [0, -0.2]);
    source.poll(state);
    state.commit();
    expect(
      ['strafe', 'aim', 'map', 'menu', 'climb', 'duck'].map((name) => state.btn(name)),
    ).toEqual([false, true, false, true, false, true]);
  });

  it('drives one player per pad with the same controls, and follows an assignment', () => {
    const state = stateOf(INPUT_PRESETS.platformer);
    const source = new GamepadSource({ getGamepads: () => [padWith([]), padWith([0])] });

    source.poll(state);
    state.commit();
    expect([state.btn('jump', 0), state.btn('jump', 1)]).toEqual([false, true]);
    expect(state.connectedPlayers).toBe(2);

    source.assign(1, 3);
    source.poll(state);
    state.commit();
    expect([state.btn('jump', 1), state.btn('jump', 3)]).toEqual([false, true]);
  });
});

describe('TouchSource', () => {
  const root = document.createElement('div');
  const controls = new Map<string, HTMLElement>();
  for (const name of ['dpad-left', 'a', 'start']) {
    const button = document.createElement('button');
    button.dataset.ncControl = name;
    controls.set(name, button);
    root.append(button);
  }
  document.body.append(root);
  const source = new TouchSource(root);
  afterEach(() => {
    source.detach();
  });

  /** jsdom lays nothing out, so the element under a pointer is the one the test names. */
  const touch = (type: string, pointerId: number, over: string | null): void => {
    document.elementFromPoint = () => (over === null ? null : (controls.get(over) ?? null));
    const event = new MouseEvent(type, { bubbles: true });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    root.dispatchEvent(event);
  };

  it('presses gamepad controls for player 1, the cross as the left stick too', () => {
    const state = stateOf([
      {
        name: 'steer',
        label: '',
        description: '',
        inputs: [{ kind: 'pad', control: 'stick-left' }],
      },
      { name: 'jump', label: '', description: '', inputs: [{ kind: 'pad', control: 'a' }] },
    ]);
    source.attach(null, state);

    touch('pointerdown', 1, 'dpad-left');
    state.commit();
    expect([state.btn('steer'), state.btn('jump'), state.btn('steer', 1)]).toEqual([
      true,
      false,
      false,
    ]);

    touch('pointermove', 1, 'a');
    state.commit();
    expect([state.btn('steer'), state.btn('jump')]).toEqual([false, true]);

    touch('pointerup', 1, null);
    state.commit();
    expect(state.btn('jump')).toBe(false);
  });

  it('presses nothing for a control no action is plugged into', () => {
    const state = stateOf(INPUT_PRESETS.platformer);
    source.attach(null, state);
    touch('pointerdown', 1, 'start');
    state.commit();
    expect(state.btn('pause')).toBe(true);

    state.setActions(tableOf([{ name: 'jump', label: '', description: '', inputs: [] }]));
    touch('pointerup', 1, null);
    touch('pointerdown', 1, 'a');
    state.commit();
    expect(state.btn('jump')).toBe(false);
  });
});

describe('the mouse over the game canvas', () => {
  /** A canvas laid out at `width`×`height` from the page's corner. */
  const canvasOf = (width: number, height: number): HTMLCanvasElement => {
    const canvas = document.createElement('canvas');
    canvas.getBoundingClientRect = () => new DOMRect(0, 0, width, height);
    return canvas;
  };
  const pointAt = (target: HTMLElement, clientX: number, clientY: number): void => {
    target.dispatchEvent(new PointerEvent('pointermove', { clientX, clientY }));
  };
  const pointer = new PointerSource({ running: () => true });
  afterEach(() => {
    pointer.detach();
  });

  it('finds the picture centred in a box of other proportions', () => {
    // A 16:10 box shows the 16:9 picture with a bar above and below.
    expect(pictureRect({ left: 0, top: 0, width: 1440, height: 900 }, 320, 180)).toEqual({
      left: 0,
      top: 45,
      width: 1440,
      height: 810,
    });
    expect(pictureRect({ left: 10, top: 0, width: 800, height: 180 }, 320, 180)).toEqual({
      left: 250,
      top: 0,
      width: 320,
      height: 180,
    });
  });

  it('reads the pixel under the pointer through the picture, not the whole box', () => {
    const canvas = canvasOf(1440, 900);
    const state = stateOf();
    pointer.attach(canvas, state);

    // 4.5 page pixels a game pixel: the picture starts 45 pixels down.
    pointAt(canvas, 720, 45 + 90 * 4.5);
    state.commit();
    expect([state.mouseX, state.mouseY]).toEqual([160, 90]);

    pointAt(canvas, 0, 45);
    state.commit();
    expect([state.mouseX, state.mouseY]).toEqual([0, 0]);
  });

  it('counts a movement in pixels of the picture, not of its box', () => {
    const canvas = canvasOf(1440, 900);
    const state = stateOf();
    pointer.attach(canvas, state);

    pointAt(canvas, 720, 450);
    pointAt(canvas, 720 + 9, 450 - 18);
    state.commit();
    expect([state.mouseDX, state.mouseDY]).toEqual([2, -4]);
  });

  it('reads nothing over the bars', () => {
    const canvas = canvasOf(1440, 900);
    const state = stateOf();
    pointer.attach(canvas, state);

    for (const y of [0, 44, 855, 899]) {
      pointAt(canvas, 720, y);
      state.commit();
      expect([state.mouseX, state.mouseY]).toEqual([null, null]);
    }
  });
});
