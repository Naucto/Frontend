import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { PagerComponent } from './pager.component';

const selected = (): string | null | undefined =>
  screen
    .getAllByRole('tab')
    .find((dot) => dot.getAttribute('aria-selected') === 'true')
    ?.getAttribute('aria-label');

describe('PagerComponent', () => {
  it('draws one dot per page and marks the current one', async () => {
    await render(PagerComponent, { inputs: { count: 5, value: 2 } });
    expect(screen.getAllByRole('tab')).toHaveLength(5);
    expect(selected()).toBe('Page 3');
  });

  it('wraps around on both arrows', async () => {
    await render(PagerComponent, { inputs: { count: 3, value: 0 } });

    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }));
    expect(selected()).toBe('Page 3');

    await userEvent.click(screen.getByRole('button', { name: 'Next page' }));
    expect(selected()).toBe('Page 1');
  });

  it('goes to the page whose dot is pressed', async () => {
    await render(PagerComponent, { inputs: { count: 4, value: 0 } });
    await userEvent.click(screen.getByRole('tab', { name: 'Page 4' }));
    expect(selected()).toBe('Page 4');
  });

  it('is one tab stop, and the arrow keys carry the focus with the page', async () => {
    await render(PagerComponent, { inputs: { count: 3, value: 0 } });
    expect(screen.getAllByRole('tab').map((dot) => dot.getAttribute('tabindex'))).toEqual([
      '0',
      '-1',
      '-1',
    ]);

    screen.getByRole('tab', { name: 'Page 1' }).focus();
    await userEvent.keyboard('{ArrowLeft}');
    expect(selected()).toBe('Page 3');
    expect(screen.getByRole('tab', { name: 'Page 3' })).toHaveFocus();
  });

  it('drops its arrows, names its dots and says what they page when told', async () => {
    await render(PagerComponent, {
      inputs: { count: 2, arrows: false, labels: ['Hightide', 'Moss Garden'], controls: 'track' },
    });
    expect(screen.queryByRole('button', { name: 'Next page' })).toBeNull();
    expect(screen.getByRole('tab', { name: 'Moss Garden' })).toHaveAttribute(
      'aria-controls',
      'track',
    );
  });
});

describe('PagerComponent on autoplay', () => {
  /** The one animation a pager runs, as the fill's own `animate` would hand it back. */
  let run: {
    onfinish: (() => void) | null;
    pause: () => void;
    play: () => void;
    cancel: () => void;
  };
  let started: number;

  beforeEach(() => {
    started = 0;
    HTMLElement.prototype.animate = function animate(): Animation {
      started += 1;
      run = { onfinish: null, pause: vi.fn(), play: vi.fn(), cancel: vi.fn() };
      return run as unknown as Animation;
    };
  });

  afterEach(() => {
    delete (HTMLElement.prototype as { animate?: unknown }).animate;
  });

  it('moves on when the fill is full, and starts the next one', async () => {
    const { fixture } = await render(PagerComponent, {
      inputs: { count: 3, value: 2, autoplay: 5000 },
    });
    expect(started).toBe(1);

    run.onfinish?.();
    await fixture.whenStable();
    expect(selected()).toBe('Page 1');
    expect(started).toBe(2);
  });

  it('holds the fill while the pointer is on the pager', async () => {
    const { fixture } = await render(PagerComponent, {
      inputs: { count: 3, value: 0, autoplay: 5000 },
    });

    await userEvent.hover(fixture.nativeElement as HTMLElement);
    await fixture.whenStable();
    expect(run.pause).toHaveBeenCalled();
  });

  it('holds the fill while told to, and runs it again once let go', async () => {
    const { fixture } = await render(PagerComponent, {
      inputs: { count: 3, value: 0, autoplay: 5000, paused: true },
    });
    await fixture.whenStable();
    expect(run.pause).toHaveBeenCalled();

    fixture.componentRef.setInput('paused', false);
    await fixture.whenStable();
    expect(run.play).toHaveBeenCalled();
  });

  it('runs nothing without a duration, and offers nothing to pause', async () => {
    await render(PagerComponent, { inputs: { count: 3, value: 0 } });
    expect(started).toBe(0);
    expect(screen.queryByRole('button', { name: 'Pause' })).toBeNull();
  });

  it('stops on its pause button, which then offers to play, and runs again on it', async () => {
    const { fixture } = await render(PagerComponent, {
      inputs: { count: 3, value: 0, autoplay: 5000 },
    });
    const toggle = screen.getByRole('button', { name: 'Pause' });
    expect(toggle.nextElementSibling).toBe(screen.getByRole('tablist'));
    expect(toggle).not.toHaveAttribute('aria-pressed');

    toggle.click();
    await fixture.whenStable();
    expect(run.pause).toHaveBeenCalled();
    expect(fixture.componentInstance.stopped()).toBe(true);

    screen.getByRole('button', { name: 'Play' }).click();
    await fixture.whenStable();
    expect(run.play).toHaveBeenCalled();
    expect(fixture.componentInstance.stopped()).toBe(false);
    expect(selected()).toBe('Page 1');
  });
});
