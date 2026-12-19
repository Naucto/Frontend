import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { KeyPanelComponent, type PanelBox, panelCorner } from './key-panel.component';

describe('panelCorner', () => {
  const well = { w: 600, h: 400 };
  const panel = { w: 200, h: 100 };
  const at = (x: number, y: number): PanelBox => ({ x, y, w: 10, h: 10 });

  it('stays where it is while the cursor is elsewhere', () => {
    expect(panelCorner('top-right', at(300, 200), panel, well)).toBe('top-right');
    expect(panelCorner('bottom-left', at(500, 20), panel, well)).toBe('bottom-left');
  });

  it('goes round the corners as the cursor follows it, never straight back', () => {
    expect(panelCorner('top-right', at(500, 20), panel, well)).toBe('bottom-left');
    expect(panelCorner('bottom-left', at(20, 350), panel, well)).toBe('top-left');
    expect(panelCorner('top-left', at(20, 20), panel, well)).toBe('top-right');
  });

  it('keeps the top corners clear of the head of the well', () => {
    // Under a panel lowered 40px, not under one that sits on the top edge.
    expect(panelCorner('top-right', at(500, 120), panel, well)).toBe('top-right');
    expect(panelCorner('top-right', at(500, 140), panel, well, { head: 40 })).toBe('bottom-left');
    expect(panelCorner('top-right', at(500, 2), panel, well, { head: 40 })).toBe('top-right');
  });

  it('keeps the bottom corner clear of the foot of the well', () => {
    // Just above the bottom edge, the cursor is under a panel that sits there, not under one lifted.
    expect(panelCorner('bottom-left', at(20, 285), panel, well, { foot: 0 })).toBe('top-left');
    expect(panelCorner('bottom-left', at(20, 340), panel, well, { foot: 60 })).toBe('bottom-left');
  });
});

describe('KeyPanelComponent', () => {
  const inputs = {
    rows: [
      { keys: ['Shift', 'Arrows'], label: 'Jump tile by tile' },
      { keys: ['plus', 'minus'], label: 'Zoom in or out', or: true },
    ],
    move: 'Move',
    label: 'Canvas keys',
    hideLabel: 'Hide help',
    showLabel: 'Show help',
  };

  it('names the panel and says the drawn keys and the choice between them', async () => {
    await render(KeyPanelComponent, { inputs });
    const panel = screen.getByRole('group', { name: 'Canvas keys' });
    expect(panel.querySelector('.sr-only')?.textContent).toContain('Arrows, Move');
    const spoken = [...panel.querySelectorAll('li > .sr-only')].map((line) => line.textContent);
    expect(spoken).toEqual(['Shift Arrows, Jump tile by tile', 'Plus or Minus, Zoom in or out']);
  });

  it('folds to the key that shows it again, and opens from it, leaving the focus where it was', async () => {
    const { fixture } = await render(KeyPanelComponent, { inputs });
    // The canvas the panel describes.
    const canvas = document.createElement('div');
    canvas.tabIndex = 0;
    document.body.append(canvas);
    canvas.focus();
    expect(screen.getByRole('button', { name: /Hide help/ }).tabIndex).toBe(-1);
    await userEvent.click(screen.getByRole('button', { name: /Hide help/ }));
    expect(document.activeElement).toBe(canvas);
    expect(screen.queryByRole('group')).toBeNull();
    expect(fixture.componentInstance.shown()).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: /Show help/ }));
    expect(screen.getByRole('group', { name: 'Canvas keys' })).toBeTruthy();
    expect(document.activeElement).toBe(canvas);
    canvas.remove();
  });
});
