import { effect, inject } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { Router } from '@angular/router';

/**
 * Describes the document by what the page shows once the page knows it, over the description of
 * its route, which `SeoService` writes back at the end of every navigation: the text is written
 * again after each, as `injectPageTitle` does for the title.
 */
export function injectPageDescription(text: () => string | null | undefined): void {
  const meta = inject(Meta);
  const router = inject(Router);
  effect(() => {
    router.lastSuccessfulNavigation();
    const description = text()?.trim();
    if (description) {
      meta.updateTag({ name: 'description', content: description });
      meta.updateTag({ property: 'og:description', content: description });
    }
  });
}
