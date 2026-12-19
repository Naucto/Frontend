import type { GfxBackend } from '../api/ports';
import type { Game } from '../game/Game';
import { FONT_WIDTH } from './Font';

/**
 * The screen of an engine with none attached: it draws nothing, and answers what a game reads back
 * (the palette, the width of a text) as a screen would, so the game runs the same unwatched.
 */
export class NullScreen implements GfxBackend {
  private readonly palette: string[] = [];

  constructor(private readonly game: Pick<Game, 'palette'>) {
    this.resetPalette();
  }

  begin(): void {}
  present(): void {}
  clear(): void {}
  camera(): void {}
  clip(): void {}
  resetClip(): void {}
  drawSprite(): void {}
  drawRegion(): void {}
  drawMap(): void {}
  setTileOverride(): void {}
  clearTileOverrides(): void {}
  pixel(): void {}
  getPixel(): number {
    return 0;
  }
  line(): void {}
  rect(): void {}
  fillRect(): void {}
  circle(): void {}
  fillCircle(): void {}
  /** The width of the last line, one glyph per code point, as a screen that drew it answers. */
  print(text: string): number {
    return Array.from(text.split('\n').at(-1) ?? '').length * FONT_WIDTH;
  }
  setCol(): void {}
  resetCol(): void {}
  setColour(index: number, hex: string): void {
    this.palette[index & 15] = hex;
  }
  getColour(index: number): string {
    return this.palette[index & 15] ?? '#000000';
  }
  resetPalette(): void {
    this.palette.splice(0, this.palette.length, ...this.game.palette);
  }
  screenCol(from: number, to: number): void {
    this.palette[from & 15] = this.palette[to & 15] ?? '#000000';
  }
  setFrameEffect(): void {}
  setLinePalette(): void {}
  setLineEffect(): void {}
  screenshot(): null {
    return null;
  }
  destroy(): void {}
}
