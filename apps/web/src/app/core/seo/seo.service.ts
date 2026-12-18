import { DOCUMENT } from '@angular/common';
import { inject, Injectable } from '@angular/core';
import { Meta } from '@angular/platform-browser';
import { type ActivatedRouteSnapshot, NavigationEnd, Router } from '@angular/router';

import { pagePath } from '../analytics/route-key';

/** What the search result under the site's name says, and what a shared link previews. */
export const SITE_DESCRIPTION =
  'Naucto is a fantasy console in your browser: draw sprites, compose music and code retro games in Lua, build them together in real time and play them online with friends.';

/**
 * What search engines read of each page. A route that declares `data.description` is meant to be
 * found and says what it is; any other (a sign-in, a callback, a page behind an account, a
 * not-found) is kept out of the index, so an unknown address the server answers with the app is
 * not taken for a page. The canonical address drops the query, which only filters or tracks.
 */
@Injectable({ providedIn: 'root' })
export class SeoService {
  private readonly document = inject(DOCUMENT);
  private readonly meta = inject(Meta);
  private readonly router = inject(Router);

  constructor() {
    this.declareSite();
    this.router.events.subscribe((event) => {
      if (event instanceof NavigationEnd) {
        this.describe(event.urlAfterRedirects);
      }
    });
  }

  private describe(url: string): void {
    let description: unknown;
    for (
      let node: ActivatedRouteSnapshot | null = this.router.routerState.snapshot.root;
      node;
      node = node.firstChild
    ) {
      description = node.data.description ?? description;
    }
    if (typeof description === 'string') {
      this.meta.updateTag({ name: 'description', content: description });
      this.meta.updateTag({ property: 'og:description', content: description });
      this.meta.removeTag('name="robots"');
    } else {
      this.meta.updateTag({ name: 'robots', content: 'noindex' });
    }
    const address = `${this.document.location.origin}${pagePath(url)}`;
    this.meta.updateTag({ property: 'og:url', content: address });
    let canonical = this.document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (!canonical) {
      canonical = this.document.createElement('link');
      canonical.rel = 'canonical';
      this.document.head.appendChild(canonical);
    }
    canonical.href = address;
  }

  /** The site's name for search results, which Google reads from a WebSite entry on any page. */
  private declareSite(): void {
    const origin = this.document.location.origin;
    const script = this.document.createElement('script');
    script.type = 'application/ld+json';
    script.text = JSON.stringify({
      '@context': 'https://schema.org',
      '@graph': [
        { '@type': 'WebSite', name: 'Naucto', url: `${origin}/` },
        {
          '@type': 'WebApplication',
          name: 'Naucto',
          url: `${origin}/`,
          description: SITE_DESCRIPTION,
          applicationCategory: 'GameApplication',
          operatingSystem: 'Any (web browser)',
        },
      ],
    });
    this.document.head.appendChild(script);
  }
}
