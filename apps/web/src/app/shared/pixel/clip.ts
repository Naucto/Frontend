/**
 * Both editors hold rectangles of small integers and neither can read the other's: palette indices
 * are not sprite numbers, so a paste that crossed would land colours on a map as tiles.
 *
 * Nor are they the same width. A palette index fits a byte; a tile is a sprite number, and the
 * second sheet's sprites start at 256, so a tile clip holds sixteen bits or it truncates them.
 */
export interface PixelClip {
  kind: 'pixels';
  w: number;
  h: number;
  cells: Uint8Array;
}

export interface TileClip {
  kind: 'tiles';
  w: number;
  h: number;
  cells: Uint16Array;
}
