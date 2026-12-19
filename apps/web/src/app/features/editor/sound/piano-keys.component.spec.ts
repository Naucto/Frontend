import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { PianoKeysComponent } from './piano-keys.component';

async function renderKeys(): Promise<{ pressed: (pitch: number) => void; released: () => void }> {
  const pressed = vi.fn<(pitch: number) => void>();
  const released = vi.fn<() => void>();
  // The outputs belong to the host directive, which only a template can listen to.
  await render(
    `<nc-piano-keys label="Keyboard" (pressed)="pressed($event)" (released)="released()" />`,
    { imports: [PianoKeysComponent], componentProperties: { pressed, released } },
  );
  return { pressed, released };
}

describe('PianoKeysComponent', () => {
  it('is one tab stop, on middle C', async () => {
    await renderKeys();

    const stops = screen
      .getAllByRole('button')
      .filter((key) => key.getAttribute('tabindex') === '0');
    expect(stops.map((key) => key.getAttribute('data-pitch'))).toEqual(['60']);
  });

  it('walks the keys with the arrows and plays the one held with Enter or Space', async () => {
    const { pressed, released } = await renderKeys();
    // One session, so the key held in one call is the one let go in the next.
    const user = userEvent.setup();
    await user.tab();
    expect(document.activeElement).toHaveAttribute('data-pitch', '60');

    await user.keyboard('{ArrowUp}{ArrowUp}{ArrowDown}');
    expect(document.activeElement).toHaveAttribute('data-pitch', '61');
    expect(document.activeElement).toHaveAttribute('tabindex', '0');

    await user.keyboard('{Enter>}');
    expect(pressed).toHaveBeenCalledWith(61);
    expect(released).not.toHaveBeenCalled();
    await user.keyboard('{/Enter}');
    expect(released).toHaveBeenCalledTimes(1);

    await user.keyboard(' ');
    expect(pressed).toHaveBeenCalledTimes(2);
    expect(released).toHaveBeenCalledTimes(2);
  });

  it('lets a key held from the keyboard go when the focus leaves the keys', async () => {
    const { released } = await renderKeys();
    await userEvent.tab();
    await userEvent.keyboard('{Enter>}');

    await userEvent.tab();

    expect(released).toHaveBeenCalledTimes(1);
  });
});
