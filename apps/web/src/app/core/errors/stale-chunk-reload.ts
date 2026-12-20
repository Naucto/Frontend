import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { ToastService } from '@naucto/ui';

import { readJson, STORAGE_KEYS, writeJson } from '../storage/local-storage';

/**
 * How long after a reload a missing chunk is taken for a real failure: the page that reload
 * brought asks for the current build's names, so reloading again would only loop.
 */
const RELOAD_WINDOW_MS = 10_000;

/** What Chromium, Firefox and Safari say when `import()` cannot fetch a module. */
const MISSING_CHUNK =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed/i;

/** Angular's code for a `@defer` block whose chunk did not load; production says only `NG0750`. */
const DEFER_LOAD_FAILED = -750;

/** Long enough to be read over a running game, which the toast must not end on its own. */
const NEW_VERSION_TOAST_MS = 60_000;

/**
 * Deals with a lazy chunk that is gone.
 *
 * A tab opened before a deploy asks for the chunk names of the build it started with, and the
 * server holds only the new build's: the import fails, and the click that asked for it does
 * nothing. A fresh page asks for the new names.
 */
@Injectable({ providedIn: 'root' })
export class StaleChunkReload {
  private readonly document = inject(DOCUMENT);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(TranslocoService);
  /** Set once this page has asked for a reload, which the browser may still be carrying out. */
  private reloading = false;
  /** The last error a failed navigation handed over, which the error handler then hears again. */
  private navigationFailure: unknown = null;
  private offered = false;

  /**
   * Answers whether `error` is a missing chunk this page takes care of.
   *
   * A navigation (`url` given) loads its address in place of the page: it was leaving the page
   * anyway. Anything else only offers a reload, since the page may hold a running game or a seat
   * at a table that a reload would end. A chunk still missing right after a reload is left to the
   * caller to report.
   */
  recover(error: unknown, url?: string): boolean {
    if (
      !(error instanceof Error) ||
      !(
        MISSING_CHUNK.test(error.message) ||
        (error as { code?: unknown }).code === DEFER_LOAD_FAILED
      )
    ) {
      return false;
    }
    if (url === undefined) {
      if (error === this.navigationFailure) {
        return this.reloading;
      }
      if (!this.offered) {
        this.offered = true;
        this.toasts.show(this.i18n.translate('update.text'), 'info', NEW_VERSION_TOAST_MS, {
          title: this.i18n.translate('update.title'),
          action: {
            label: this.i18n.translate('update.reload'),
            run: () => {
              this.document.location.reload();
            },
          },
        });
      }
      return true;
    }
    this.navigationFailure = error;
    const now = Date.now();
    if (
      now - readJson<number>(STORAGE_KEYS.staleChunkReloadAt, 0, sessionStorage) <
      RELOAD_WINDOW_MS
    ) {
      return this.reloading;
    }
    writeJson(STORAGE_KEYS.staleChunkReloadAt, now, sessionStorage);
    // A storage that keeps nothing cannot tell the next page it was a reload, which would loop.
    if (readJson<number>(STORAGE_KEYS.staleChunkReloadAt, 0, sessionStorage) !== now) {
      return false;
    }
    this.reloading = true;
    // `assign` goes through `beforeunload`, so the editor still asks before leaving unsaved work.
    this.document.location.assign(url);
    return true;
  }
}
