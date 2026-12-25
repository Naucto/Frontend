import { effect, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { Router } from '@angular/router';

/**
 * Names the document after what the page shows once the page knows it, over the route's own title,
 * which stays until then. The site's name is left out: a search result shows it above the title,
 * and a tab has the icon. The router writes the route's title back at the end of every
 * navigation, one that only changes the query or the fragment too, so the name is written again
 * after each.
 */
export function injectPageTitle(name: () => string | null | undefined): void {
  const title = inject(Title);
  const router = inject(Router);
  effect(() => {
    router.lastSuccessfulNavigation();
    const named = name()?.trim();
    if (named) {
      title.setTitle(named);
    }
  });
}
