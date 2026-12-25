import { effect, inject } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { Router } from '@angular/router';

/**
 * Keeps an address that names nothing out of search results, once the page knows it. The server
 * answers every address with the app and a 200, so a game taken down or a mistyped doc would be
 * indexed as a page saying it does not exist. Only an absence counts: a request that failed says
 * nothing of the page, and would take one that exists out of the index.
 *
 * `SeoService` writes the route's own answer back at the end of every navigation, so this one is
 * written again after each, as `injectPageTitle` does for the title.
 */
export function injectPageAbsence(absent: () => boolean): void {
  const meta = inject(Meta);
  const router = inject(Router);
  let marked = false;
  effect(() => {
    router.lastSuccessfulNavigation();
    if (absent()) {
      meta.updateTag({ name: 'robots', content: 'noindex' });
      marked = true;
    } else if (marked) {
      meta.removeTag('name="robots"');
      marked = false;
    }
  });
}
