import { Component, signal, type TemplateRef, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';

import { DisabledScopeDirective } from './disabled-scope.directive';
import { SplitButtonComponent } from './split-button.component';

@Component({
  imports: [DisabledScopeDirective, SplitButtonComponent],
  template: `
    <div [ncDisabledScope]="closed()">
      <nc-split-button
        [(checked)]="on"
        label="Metronome"
        menuLabel="Metronome settings"
        [menu]="menu">
        Metronome
      </nc-split-button>
    </div>
    <ng-template #menu><p>Beat</p></ng-template>
  `,
})
class HostComponent {
  readonly on = signal(false);
  readonly closed = signal(false);
  readonly menu = viewChild.required<TemplateRef<unknown>>('menu');
}

describe('SplitButtonComponent', () => {
  let fixture: ReturnType<typeof TestBed.createComponent<HostComponent>>;

  const main = (): HTMLButtonElement =>
    fixture.nativeElement.querySelector('[role="switch"]') as HTMLButtonElement;
  const menu = (): HTMLButtonElement =>
    fixture.nativeElement.querySelector('[aria-label="Metronome settings"]') as HTMLButtonElement;

  beforeEach(() => {
    fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
  });

  it('switches on and off from its main half', () => {
    expect(main().getAttribute('aria-checked')).toBe('false');
    main().click();
    fixture.detectChanges();
    expect(fixture.componentInstance.on()).toBe(true);
    expect(main().getAttribute('aria-checked')).toBe('true');
  });

  it('opens its menu from the other half without switching', () => {
    menu().click();
    fixture.detectChanges();
    expect(menu().getAttribute('aria-expanded')).toBe('true');
    expect(document.body.textContent).toContain('Beat');
    expect(fixture.componentInstance.on()).toBe(false);
  });

  it('draws the bar size on a large frame, both halves', () => {
    const bar = TestBed.createComponent(SplitButtonComponent);
    bar.componentRef.setInput('size', 'bar');
    bar.componentRef.setInput('menuLabel', 'Settings');
    bar.componentRef.setInput('menu', fixture.componentInstance.menu());
    bar.detectChanges();
    const halves = [...(bar.nativeElement as HTMLElement).querySelectorAll('button')];
    expect(halves.map((half) => half.classList.contains('raised-lg'))).toEqual([true, true]);
    expect(halves.some((half) => half.classList.contains('raised-sm'))).toBe(false);
  });

  it('closes both halves with the scope around it', () => {
    fixture.componentInstance.closed.set(true);
    fixture.detectChanges();
    expect(main().disabled).toBe(true);
    expect(menu().disabled).toBe(true);
  });
});
