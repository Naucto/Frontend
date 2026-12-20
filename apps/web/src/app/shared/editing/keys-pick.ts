import {
  afterNextRender,
  effect,
  inject,
  Injector,
  type Signal,
  signal,
  untracked,
} from '@angular/core';

/** What the choice opens on and puts back, and the canvas it is opened from. */
export interface KeysPickOptions<T> {
  /** The canvas's keyboard mode; the choice goes when it ends, however it ends. */
  keyboard: Signal<boolean>;
  /** What is chosen now, which Escape puts back. */
  value: () => T;
  restore: (value: T) => void;
  /** What in it takes the focus when it opens. */
  focus: string;
  /** Back to the canvas, still in keyboard mode. */
  resume: () => void;
  /** Out of keyboard mode, when the focus went somewhere else. */
  leave: () => void;
}

export interface KeysPick {
  readonly picking: Signal<boolean>;
  /** Where it is drawn, told by `nc-keys-pick` while it is. */
  attach: (element: HTMLElement | null) => void;
  open: () => void;
  onKey: (event: KeyboardEvent) => void;
  onFocusOut: (event: FocusEvent) => void;
}

/**
 * The choice a canvas in keyboard mode opens beside its cursor with T (a colour, a tile), so it is
 * made without leaving the canvas. Opened, it holds the canvas's keyboard mode while the focus is
 * in it; Enter keeps what the arrows chose, Escape puts back what it opened on, and either goes
 * back to the canvas. The focus leaving it any other way takes the choice and the mode with it.
 * Called in an injection context.
 */
export function injectKeysPick<T>(options: KeysPickOptions<T>): KeysPick {
  const injector = inject(Injector);
  const picking = signal(false);
  let from: T | null = null;
  let element: HTMLElement | null = null;
  // However the keyboard mode ends (the switch, a press of the pointer), the choice goes with it:
  // it lives in the mode's overlay, which may be gone before its focus can say so.
  effect(() => {
    if (!options.keyboard()) {
      untracked(() => {
        picking.set(false);
      });
    }
  });
  return {
    picking,
    attach: (drawn) => {
      element = drawn;
    },
    // Open, and so holding the canvas's keyboard mode, before the focus leaves the canvas.
    open: () => {
      from = options.value();
      picking.set(true);
      afterNextRender(
        () => {
          element?.querySelector<HTMLElement>(options.focus)?.focus();
        },
        { injector },
      );
    },
    // Its keys stay its own: a letter there must not change the canvas's tool behind it. A
    // shortcut with a modifier goes on up, as it does from the canvas: undo, the command palette.
    onKey: (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) {
        return;
      }
      event.stopPropagation();
      if (event.key !== 'Enter' && event.key !== 'Escape') {
        return;
      }
      event.preventDefault();
      if (event.key === 'Escape' && from !== null) {
        options.restore(from);
      }
      picking.set(false);
      options.resume();
    },
    onFocusOut: (event) => {
      const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
      if (!picking() || element?.contains(to)) {
        return;
      }
      picking.set(false);
      options.leave();
    },
  };
}
