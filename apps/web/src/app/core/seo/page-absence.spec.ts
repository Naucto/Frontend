import { Component, inject, input, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter, withComponentInputBinding } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { injectPageAbsence } from './page-absence';
import { SeoService } from './seo.service';

const found = signal(true);

@Component({ template: '' })
class GamePage {
  readonly id = input('');
  constructor() {
    inject(SeoService);
    injectPageAbsence(() => this.id() === 'gone' || !found());
  }
}

describe('injectPageAbsence', () => {
  const robots = (): string | null =>
    document.head.querySelector('meta[name="robots"]')?.getAttribute('content') ?? null;

  const visit = async (harness: RouterTestingHarness, url: string): Promise<void> => {
    await harness.navigateByUrl(url);
    await harness.fixture.whenStable();
  };

  beforeEach(() => {
    document.head.querySelector('meta[name="robots"]')?.remove();
    found.set(true);
    TestBed.configureTestingModule({
      providers: [
        provideRouter(
          [{ path: 'play/:id', component: GamePage, data: { description: 'A game.' } }],
          withComponentInputBinding(),
        ),
      ],
    });
  });

  it('keeps an address that names nothing out of the index, and leaves the others in', async () => {
    const harness = await RouterTestingHarness.create();
    await visit(harness, '/play/here');
    expect(robots()).toBeNull();

    await visit(harness, '/play/gone');
    expect(robots()).toBe('noindex');

    await visit(harness, '/play/here');
    expect(robots()).toBeNull();
  });

  it('still says so after a navigation that only changes the query', async () => {
    const harness = await RouterTestingHarness.create();
    await visit(harness, '/play/gone');
    await visit(harness, '/play/gone?session=1');

    expect(robots()).toBe('noindex');
  });

  it('takes it back when the page turns up without a navigation', async () => {
    found.set(false);
    const harness = await RouterTestingHarness.create();
    await visit(harness, '/play/here');
    expect(robots()).toBe('noindex');

    found.set(true);
    await harness.fixture.whenStable();
    expect(robots()).toBeNull();
  });
});
