import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { RevealDirective } from './reveal.directive';
import { TypedTitleComponent } from './typed-title.component';

@Component({
  imports: [RevealDirective, TypedTitleComponent],
  template: `
    <section ncReveal>
      <h2>
        <nc-typed-title text="What will" accent="you" after="make today?" />
      </h2>
    </section>
  `,
})
class Host {}

describe('TypedTitleComponent', () => {
  it('reads as one sentence and shows its words where nothing watches the window', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const heading = (fixture.nativeElement as HTMLElement).querySelector('h2')!;
    const spoken = heading.querySelector('.sr-only')!;
    const shown = heading.querySelector('[aria-hidden="true"] .absolute')!;

    expect(spoken.textContent).toBe('What will you make today?');
    expect(shown.textContent).toBe('What will you make today?');
    expect(shown.querySelector('.text-gold-ink')?.textContent).toBe(' you');
    expect(heading.closest('section')?.hasAttribute('data-shown')).toBe(true);
  });
});
