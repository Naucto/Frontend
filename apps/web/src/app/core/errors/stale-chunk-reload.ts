import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';

import { readJson, STORAGE_KEYS, writeJson } from '../storage/local-storage';

/**
 * How long after a reload a missing chunk is taken for a real failure: the page that reload
 * brought asks for the current build's names, so reloading again would only loop.
 */
const RELOAD_WINDOW_MS = 10_000;

/** What Chromium, Firefox and Safari say when `import()` cannot fetch a module. */
const MISSING_CHUNK =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

/**
 * Loads the page again when a lazy chunk is gone.
 *
 * A tab opened before a deploy asks for the chunk names of the build it started with, and the
 * server holds only the new build's: the import fails, and the click that asked for it does
 * nothing. A fresh page asks for the new names.
 */
@Injectable({ providedIn: 'root' })
export class StaleChunkReload {
  private readonly document = inject(DOCUMENT);
  /** Set once this page has asked for a reload, which the browser may still be carrying out. */
  private reloading = false;

  /**
   * Answers whether `error` is a missing chunk this page takes care of, loading `url` (the page
   * shown, when absent) in its place. A chunk still missing right after a reload is left to the
   * caller to report.
   */
  recover(error: unknown, url?: string): boolean {
    if (!(error instanceof Error) || !MISSING_CHUNK.test(error.message)) {
      return false;
    }
    const now = Date.now();
    if (
      now - readJson<number>(STORAGE_KEYS.staleChunkReloadAt, 0, sessionStorage) <
      RELOAD_WINDOW_MS
    ) {
      // One failed navigation reaches both the router's handler and the app's error handler.
      return this.reloading;
    }
    writeJson(STORAGE_KEYS.staleChunkReloadAt, now, sessionStorage);
    // A storage that keeps nothing cannot tell the next page it was a reload, which would loop.
    if (readJson<number>(STORAGE_KEYS.staleChunkReloadAt, 0, sessionStorage) !== now) {
      return false;
    }
    this.reloading = true;
    // `assign` goes through `beforeunload`, so the editor still asks before leaving unsaved work.
    this.document.location.assign(url ?? this.document.location.href);
    return true;
  }
}
