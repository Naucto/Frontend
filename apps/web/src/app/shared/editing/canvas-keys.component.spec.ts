import { type PanelBox } from '@naucto/ui';

import { besideCursor } from './canvas-keys.component';

describe('besideCursor', () => {
  const well = { w: 600, h: 400 };
  const pop = { w: 200, h: 150 };
  const at = (x: number, y: number): PanelBox => ({ x, y, w: 10, h: 10 });

  it('opens right of the cursor, level with it', () => {
    expect(besideCursor(at(100, 120), pop, well)).toEqual({ x: 122, y: 120 });
  });

  it('opens left of the cursor where the right side has no room', () => {
    expect(besideCursor(at(450, 120), pop, well)).toEqual({ x: 238, y: 120 });
  });

  it('stays under the head and over the foot of the well', () => {
    expect(besideCursor(at(100, 2), pop, well, { head: 36 }).y).toBe(42);
    expect(besideCursor(at(100, 380), pop, well, { foot: 30 }).y).toBe(214);
  });
});
