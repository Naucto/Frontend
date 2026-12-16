export const PITCH_MIN = 24;
export const PITCH_MAX = 95;
// Measured off the artboard: a row tall enough to grab a note by its edge, a key column wide enough
// for a note name.
export const ROW_H = 20;
export const KEY_W = 52;
export const RULER_H = 24;

const BLACK = new Set([1, 3, 6, 8, 10]);

export const isBlack = (pitch: number): boolean => BLACK.has(pitch % 12);
