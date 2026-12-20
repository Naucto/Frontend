import type { TutorialAssets } from '@naucto/engine';

import { type DocPage } from './docs.service';

/**
 * Session-storage key of a docs page's game: the new-game page takes the bare key and re-files the
 * seed under `naucto.seed.<project id>`, which is the only one the editor reads.
 */
export const SEED_KEY = 'naucto.seed';

export interface GameSeed {
  name: string;
  code: string;
  assets: TutorialAssets | null;
}

/** Leaves a tutorial's code, sheet, map, sound and name for the next game created. */
export function seedNewGame(page: DocPage): void {
  if (!page.lua) {
    return;
  }
  const seed: GameSeed = {
    name: page.title.replace(/^Build /, ''),
    code: page.lua,
    assets: page.assets,
  };
  sessionStorage.setItem(SEED_KEY, JSON.stringify(seed));
}
