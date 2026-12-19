import { Component, viewChild } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';

import { CarouselHoldDirective } from './carousel-hold.directive';

@Component({
  imports: [CarouselHoldDirective],
  template: `
    <div ncCarouselHold>
      <button type="button">Pause</button>
    </div>
    <button type="button">Elsewhere</button>
  `,
})
class Host {
  readonly hold = viewChild.required(CarouselHoldDirective);
}

const setup = (): { hold: CarouselHoldDirective; inside: HTMLElement; outside: HTMLElement } => {
  const fixture = TestBed.createComponent(Host);
  fixture.detectChanges();
  const [inside, outside] = (fixture.nativeElement as HTMLElement).querySelectorAll('button');
  return { hold: fixture.componentInstance.hold(), inside: inside!, outside: outside! };
};

describe('CarouselHoldDirective', () => {
  it('holds while the focus is inside, and lets go once it leaves', () => {
    const { hold, inside, outside } = setup();
    inside.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    expect(hold.held()).toBe(true);

    inside.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
    expect(hold.held()).toBe(false);
  });

  it('turns again on Play though the focus stays on the button pressed', () => {
    const { hold, inside } = setup();
    inside.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    hold.stop(true);
    expect(hold.stopped()).toBe(true);

    hold.stop(false);
    expect(hold.stopped()).toBe(false);
    expect(hold.held()).toBe(false);
  });

  it('holds while the pointer is over it', () => {
    const { hold, inside } = setup();
    inside.parentElement!.dispatchEvent(new PointerEvent('pointerenter'));
    expect(hold.held()).toBe(true);
    inside.parentElement!.dispatchEvent(new PointerEvent('pointerleave'));
    expect(hold.held()).toBe(false);
  });
});
