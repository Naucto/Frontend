import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { beforeEach, describe, expect, it } from 'vitest';

import { SeoService } from './seo.service';

@Component({ template: '' })
class BlankPage {}

describe('SeoService', () => {
  const content = (selector: string): string | null =>
    document.head.querySelector(`meta[${selector}]`)?.getAttribute('content') ?? null;
  const canonical = (): string | null =>
    document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.href ?? null;

  const visit = async (url: string): Promise<void> => {
    TestBed.inject(SeoService);
    await TestBed.inject(Router).navigateByUrl(url);
  };

  beforeEach(() => {
    document.head
      .querySelectorAll('meta, link[rel="canonical"], script[type="application/ld+json"]')
      .forEach((element) => {
        element.remove();
      });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([
          { path: 'hub', component: BlankPage, data: { description: 'Games to play.' } },
          { path: 'sign-in', component: BlankPage },
        ]),
      ],
    });
  });

  it('describes a page that declares a description and lets it be indexed', async () => {
    await visit('/hub');

    expect(content('name="description"')).toBe('Games to play.');
    expect(content('property="og:description"')).toBe('Games to play.');
    expect(content('name="robots"')).toBeNull();
  });

  it('keeps a page without a description out of the index', async () => {
    await visit('/hub');
    await TestBed.inject(Router).navigateByUrl('/sign-in');

    expect(content('name="robots"')).toBe('noindex');
  });

  it('names the address without its query as the canonical one', async () => {
    await visit('/hub?shelf=new#top');

    expect(canonical()).toBe(`${location.origin}/hub`);
    expect(content('property="og:url"')).toBe(`${location.origin}/hub`);
  });

  it('declares the site once, under its name', async () => {
    await visit('/hub');
    await TestBed.inject(Router).navigateByUrl('/sign-in');

    const entries = document.head.querySelectorAll('script[type="application/ld+json"]');
    expect(entries).toHaveLength(1);
    expect(JSON.parse(entries[0]?.textContent ?? '{}')['@graph'][0]).toMatchObject({
      '@type': 'WebSite',
      name: 'Naucto',
    });
  });
});
