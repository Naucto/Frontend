import { ChangeDetectionStrategy, Component, viewChild } from '@angular/core';
import { render } from '@testing-library/angular';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LcdComponent } from './lcd.component';

@Component({
  selector: 'nc-lcd-log',
  imports: [LcdComponent],
  template: `
    <nc-lcd follow>
      <p>line</p>
    </nc-lcd>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class LogHarness {
  readonly lcd = viewChild.required(LcdComponent);
}

/** A view 100 tall over a log as tall as a test says, which jsdom would lay out as nothing. */
class Log {
  private resized: () => void = () => undefined;
  private printed: () => void = () => undefined;
  private height = 300;
  view!: HTMLElement;
  /** The last line of the log as it opens. */
  last!: HTMLElement;
  lcd!: LcdComponent;

  constructor() {
    const watch = (callback: () => void): void => {
      this.resized = callback;
    };
    const watchLines = (callback: () => void): void => {
      this.printed = callback;
    };
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: () => void) {
          watch(callback);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
    vi.stubGlobal(
      'MutationObserver',
      class {
        constructor(callback: () => void) {
          watchLines(callback);
        }
        observe(): void {}
        disconnect(): void {}
      },
    );
  }

  async open(): Promise<void> {
    const { container, fixture } = await render(LogHarness);
    fixture.detectChanges();
    this.lcd = fixture.componentInstance.lcd();
    this.view = container.querySelector<HTMLElement>('.veil') ?? container;
    let top = 0;
    Object.defineProperties(this.view, {
      clientHeight: { value: 100 },
      scrollHeight: { get: () => this.height },
      scrollTop: {
        get: () => top,
        set: (to: number) => {
          top = Math.max(0, Math.min(to, this.height - 100));
        },
      },
    });
    this.last = this.view.querySelector('p') ?? this.view;
    const opened = this.height;
    this.view.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    this.last.getBoundingClientRect = () => new DOMRect(0, opened - 24 - top, 100, 24);
    this.resized();
  }

  /** A line put in the page, before the frame that lays it out. */
  append(by: number): void {
    this.height += by;
    this.printed();
  }

  grow(by: number): void {
    this.append(by);
    this.resized();
  }

  scroll(by: number): void {
    this.view.scrollTop += by;
    this.view.dispatchEvent(new Event('scroll'));
  }

  get below(): number {
    return this.height - 100 - this.view.scrollTop;
  }
}

describe('LcdComponent, following a log', () => {
  let log: Log;

  beforeEach(async () => {
    log = new Log();
    await log.open();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('opens at the end and stays there as lines come in', () => {
    expect(log.below).toBe(0);
    log.grow(24);
    expect(log.below).toBe(0);
  });

  it('stops at the smallest move up, and the browser then holds what is read in place', () => {
    log.scroll(-3);
    log.grow(24);
    expect(log.below).toBe(27);
    expect(log.view.style.overflowAnchor).toBe('');
  });

  it('is not stopped by a line that comes in before its own scroll is told', () => {
    log.append(24);
    log.scroll(0);
    log.grow(24);
    expect(log.below).toBe(0);
    expect(log.view.style.overflowAnchor).toBe('none');
  });

  it('follows again once the reader is back at the end', () => {
    log.scroll(-150);
    log.scroll(50);
    log.grow(24);
    expect(log.below).toBe(124);
    log.scroll(124);
    log.grow(24);
    expect(log.below).toBe(0);
  });

  it('is caught up with at the line the reader left from, however far its end has moved', () => {
    log.scroll(-150);
    log.grow(120);
    log.grow(120);
    log.scroll(100);
    expect(log.below).toBe(290);
    log.scroll(50);
    expect(log.below).toBe(0);
    log.grow(24);
    expect(log.below).toBe(0);
  });

  it('is read line by line once it is quiet, and followed again from its real end', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    log.scroll(-150);
    log.grow(240);
    vi.advanceTimersByTime(600);
    log.scroll(160);
    expect(log.below).toBe(230);
    // One line on its own does not make it a log that prints.
    log.grow(24);
    log.scroll(10);
    expect(log.below).toBe(244);
    log.scroll(243);
    expect(log.below).toBe(0);
    log.grow(24);
    expect(log.below).toBe(0);
  });

  it('leaves the end on a wheel or a key that asks to go up, before the view has moved', () => {
    log.view.dispatchEvent(new WheelEvent('wheel', { deltaY: 100 }));
    log.grow(24);
    expect(log.below).toBe(0);
    log.view.dispatchEvent(new WheelEvent('wheel', { deltaY: -100 }));
    log.grow(24);
    expect(log.below).toBe(24);

    log.lcd.toEnd();
    log.view.dispatchEvent(new KeyboardEvent('keydown', { key: 'PageUp' }));
    log.grow(24);
    expect(log.below).toBe(24);
  });

  it('lets a last line taller than the view be read down to its end', () => {
    log.last.getBoundingClientRect = () => new DOMRect(0, -log.view.scrollTop, 100, 300);
    log.scroll(-200);
    log.scroll(50);
    expect(log.below).toBe(150);
    log.scroll(150);
    log.grow(24);
    expect(log.below).toBe(0);
  });

  it('follows again once the view has grown until the end is in it', () => {
    log.scroll(-50);
    log.grow(-50);
    log.grow(24);
    expect(log.below).toBe(0);
  });

  it('is caught up with by any move down once that line has left the log', () => {
    log.scroll(-150);
    log.grow(120);
    log.grow(120);
    log.last.remove();
    log.scroll(10);
    expect(log.below).toBe(0);
  });

  it('goes back to the end when told the log starts over', () => {
    log.scroll(-150);
    log.lcd.toEnd();
    expect(log.below).toBe(0);
    log.grow(24);
    expect(log.below).toBe(0);
  });
});
