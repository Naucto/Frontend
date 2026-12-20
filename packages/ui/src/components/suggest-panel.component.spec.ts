import { placeSuggestPanel, scrolledOut } from './suggest-panel.component';

const VIEW = { width: 1440, height: 900 };

/** A field 400 wide and 42 high, its top at `top`. */
function field(
  top: number,
  left = 500,
): { top: number; bottom: number; left: number; width: number } {
  return { top, bottom: top + 42, left, width: 400 };
}

describe('placeSuggestPanel', () => {
  it('drops under the field, as wide as it, a gap below', () => {
    expect(placeSuggestPanel(field(100), VIEW, { height: 200, minWidth: 0 })).toEqual({
      side: 'below',
      left: 500,
      width: 400,
      offset: 148,
      // Down to the window's edge, less the shadow and the margin.
      maxHeight: 900 - 6 - 6 - 148,
    });
  });

  it('goes over the field when the list fits only there', () => {
    const place = placeSuggestPanel(field(700), VIEW, { height: 300, minWidth: 0 });

    expect(place.side).toBe('above');
    // Its bottom edge sits a gap and a shadow over the field's top.
    expect(place.offset).toBe(900 - (700 - 6 - 6));
    expect(place.maxHeight).toBe(700 - 6 - 6 - 6);
  });

  it('stays under the field when there is more room there, even if the list does not fit', () => {
    const place = placeSuggestPanel(
      field(300),
      { width: 1440, height: 700 },
      {
        height: 2000,
        minWidth: 0,
      },
    );

    expect(place.side).toBe('below');
    expect(place.maxHeight).toBe(700 - 6 - 6 - 348);
  });

  it('stays under the field when the list fits there, though there is more room above', () => {
    expect(placeSuggestPanel(field(600), VIEW, { height: 100, minWidth: 0 }).side).toBe('below');
  });

  it('overhangs a narrow field evenly to reach its least width', () => {
    const place = placeSuggestPanel(field(100), VIEW, { height: 100, minWidth: 480 });

    expect(place.width).toBe(480);
    expect(place.left).toBe(460);
  });

  it('keeps inside the window when the overhang would cross its edge', () => {
    const place = placeSuggestPanel(field(100, 10), VIEW, { height: 100, minWidth: 480 });

    expect(place.left).toBe(6);
    expect(place.width).toBe(480);
  });

  it('is never wider than the window', () => {
    const place = placeSuggestPanel(
      field(100, 0),
      { width: 360, height: 640 },
      {
        height: 100,
        minWidth: 480,
      },
    );

    expect(place.width).toBe(348);
    expect(place.left).toBe(6);
  });

  it('never answers a negative height', () => {
    const place = placeSuggestPanel(
      field(0),
      { width: 1440, height: 50 },
      {
        height: 100,
        minWidth: 0,
      },
    );

    expect(place.maxHeight).toBe(0);
  });
});

describe('scrolledOut', () => {
  const column = { top: 100, bottom: 700, left: 1000, right: 1400 };
  const at = (top: number): { top: number; bottom: number; left: number; right: number } => ({
    top,
    bottom: top + 42,
    left: 1020,
    right: 1380,
  });

  it('keeps a field that shows in its column, even partly', () => {
    expect(scrolledOut(at(300), column)).toBe(false);
    expect(scrolledOut(at(80), column)).toBe(false);
    expect(scrolledOut(at(680), column)).toBe(false);
  });

  it('drops a field scrolled past either edge of its column', () => {
    expect(scrolledOut(at(58), column)).toBe(true);
    expect(scrolledOut(at(700), column)).toBe(true);
  });

  it('drops a field scrolled out sideways', () => {
    expect(scrolledOut({ top: 300, bottom: 342, left: 1400, right: 1700 }, column)).toBe(true);
    expect(scrolledOut({ top: 300, bottom: 342, left: 600, right: 1000 }, column)).toBe(true);
  });
});
