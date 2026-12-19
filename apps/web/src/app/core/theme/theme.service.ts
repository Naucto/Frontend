import { computed, effect, Injectable, signal } from '@angular/core';

import { readJson, STORAGE_KEYS, writeJson } from '../storage/local-storage';

const readTheme = (): ThemePreference => {
  try {
    const stored = localStorage.getItem(STORAGE_KEYS.theme);
    return stored === 'dark' || stored === 'light' ? stored : 'system';
  } catch {
    return 'system';
  }
};

export type ThemePreference = 'dark' | 'light' | 'system';

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly theme = signal<ThemePreference>(readTheme());
  readonly reduceMotion = signal<boolean>(readJson<boolean>(STORAGE_KEYS.reduceMotion, false));
  /** The FPS readout on every game screen, in the editor's viewer as much as on a game page. */
  readonly showFps = signal<boolean>(readJson<boolean>(STORAGE_KEYS.showFps, true));
  /** The scanline and phosphor veils the design lays over anything that reads as a screen. */
  readonly screenVeil = signal<boolean>(readJson<boolean>(STORAGE_KEYS.screenVeil, true));

  /** Tracks the OS preference so `effective` is right while the theme is `system`. */
  private readonly systemLight = signal(false);
  /** Tracks the OS asking for less motion, which `still` honours beside the app's own setting. */
  private readonly systemStill = signal(false);

  /**
   * Whether what moves is to be shown already arrived: the app's setting or the system asks for
   * it. What decides once, before it is in the page, reads this rather than `prefersStill`, which
   * finds the mark on `<html>` only from an element already under it.
   */
  readonly still = computed(() => this.reduceMotion() || this.systemStill());

  /**
   * The theme actually in force, `dark` or `light`.
   *
   * Canvases read their colours from CSS custom properties at paint time, so they must repaint when
   * this changes: read it inside the redraw effect and the flip is picked up for free.
   */
  readonly effective = computed<'dark' | 'light'>(() => {
    const theme = this.theme();
    if (theme !== 'system') {
      return theme;
    }
    return this.systemLight() ? 'light' : 'dark';
  });

  constructor() {
    const media = window.matchMedia('(prefers-color-scheme: light)');
    this.systemLight.set(media.matches);
    media.addEventListener('change', (event) => {
      this.systemLight.set(event.matches);
    });
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    this.systemStill.set(motion.matches);
    motion.addEventListener('change', (event) => {
      this.systemStill.set(event.matches);
    });
    effect(() => {
      const root = document.documentElement;
      if (this.theme() === 'system') {
        delete root.dataset.theme;
      } else {
        root.dataset.theme = this.theme();
      }
      try {
        // Plain string: index.html reads it before Angular boots to avoid a theme flash.
        localStorage.setItem(STORAGE_KEYS.theme, this.theme());
      } catch {
        /* ignore */
      }
    });
    effect(() => {
      const root = document.documentElement;
      if (this.still()) {
        root.dataset.reduceMotion = '';
      } else {
        delete root.dataset.reduceMotion;
      }
      writeJson(STORAGE_KEYS.reduceMotion, this.reduceMotion());
    });
    effect(() => {
      writeJson(STORAGE_KEYS.showFps, this.showFps());
    });
    effect(() => {
      const root = document.documentElement;
      if (this.screenVeil()) {
        delete root.dataset.noVeil;
      } else {
        root.dataset.noVeil = '';
      }
      writeJson(STORAGE_KEYS.screenVeil, this.screenVeil());
    });
  }

  toggle(): void {
    this.theme.set(this.effective() === 'dark' ? 'light' : 'dark');
  }
}
