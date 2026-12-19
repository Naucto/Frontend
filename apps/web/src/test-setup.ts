import '@testing-library/jest-dom/vitest';

import { afterEach } from 'vitest';

// jsdom has no matchMedia; ThemeService reads prefers-* queries at startup.
if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
  window.matchMedia = (query: string): MediaQueryList =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    }) as MediaQueryList;
}

// jsdom lays nothing out, so it has no scrolling to do; a list that follows its keyboard calls it.
if (typeof Element !== 'undefined' && typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = (): void => undefined;
}

// The builder runs every spec file of a worker in one page (`isolate` is off), and what a test
// leaves outside its injector outlives TestBed's reset: a preference in the storage, the mark
// ThemeService puts on <html> for it. Left there, it reaches whichever file that worker runs next,
// which then reads the app as set to reduce motion. Each test starts from a blank page instead.
afterEach(() => {
  try {
    localStorage.clear();
  } catch {
    /* a runner with no storage has nothing to leave behind */
  }
  const root = document.documentElement;
  for (const name of root.getAttributeNames()) {
    if (name.startsWith('data-')) {
      root.removeAttribute(name);
    }
  }
});
