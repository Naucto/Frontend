import { describe, expect, it } from 'vitest';

import { printed } from './landing-section.directive';

const glyph = (): string => '#';
const BLANK = '\u00A0';

describe('printed', () => {
  it('is blank before the cursor starts, and keeps every space', () => {
    expect(printed('Build and play', -1, glyph)).toBe(
      `${BLANK.repeat(5)} ${BLANK.repeat(3)} ${BLANK.repeat(4)}`,
    );
  });

  it('garbles what the cursor just passed and leaves the rest blank', () => {
    expect(printed('together', 3, glyph)).toBe(`###_${BLANK.repeat(4)}`);
  });

  it('settles a character once the cursor is well past it', () => {
    expect(printed('Build and play', 11, glyph)).toBe(`Bui## ### #_${BLANK.repeat(2)}`);
  });

  it('is the text itself once the cursor has left it behind', () => {
    expect(printed('in one click.', 13 + 8, glyph)).toBe('in one click.');
  });
});
