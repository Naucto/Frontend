import * as Y from 'yjs';

import type { EditableGame } from './EditableGame';

/**
 * What a game may hold to be published: the four categories of `computeSizeReport` together, not
 * the document they are stored in. The server cannot check it, since it does not read games; it
 * caps the stored document instead. Each sprite pixel is an entry of its own there, about twenty
 * bytes for the one it counts here, so an art-heavy game can reach that cap well before this one.
 */
export const GAME_SIZE_CEILING = 1024 * 1024;

export interface SizeReport {
  code: number;
  /** Sprite pixels, sprite flags and the 16-slot palette — every graphics byte. */
  sprites: number;
  map: number;
  sound: number;
  /** What the game holds, held to `GAME_SIZE_CEILING`. */
  total: number;
  /** Size of the full encoded Yjs update: what is uploaded, and what the server caps. */
  encoded: number;
}

const utf8 = (text: string): number => new TextEncoder().encode(text).length;

/** Effective content size of a game: what the player would download, not CRDT history. */
export function computeSizeReport(game: EditableGame): SizeReport {
  let code = 0;
  for (const file of game.files) {
    code += utf8(file.text.toString());
  }
  // Every sheet and map counts, since this measure gates publishing.
  let sprites = 0;
  for (const sheet of game.sheets) {
    for (const pixel of sheet.pixels) {
      if (pixel !== 0) {
        sprites++;
      }
    }
    sprites += sheet.flags.reduce((count, flag) => count + (flag !== 0 ? 1 : 0), 0);
  }
  let map = 0;
  for (const gameMap of game.maps) {
    for (const tile of gameMap.tiles) {
      if (tile !== 0) {
        map++;
      }
    }
  }
  let sound = 0;
  for (const collection of [game.instruments, game.patterns, game.songs, game.sfx, game.samples]) {
    collection.forEach((entry) => (sound += utf8(entry)));
  }
  // The palette counts as graphics, so the four segments add up to the total.
  sprites += game.paletteArray.length * 7;
  const total = code + sprites + map + sound;
  return {
    code,
    sprites,
    map,
    sound,
    total,
    encoded: Y.encodeStateAsUpdate(game.doc).byteLength,
  };
}
