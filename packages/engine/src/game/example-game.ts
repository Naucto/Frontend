import * as Y from 'yjs';

import { EditableGame } from './EditableGame';
import { applyTutorialAssets, type TutorialAssets } from './tutorial-assets';

/**
 * A game built from an example with no backend: the starter game on a document of its own, its
 * main file holding the example's code and its sheet, map and sound the example's assets.
 */
export function exampleGame({
  lua,
  assets,
}: {
  lua: string;
  assets?: TutorialAssets | null;
}): EditableGame {
  const game = new EditableGame(new Y.Doc());
  game.seedDefaults();
  // Replaced in place rather than added, so the entry keeps the id every starter game shares.
  const main = game.entryFile;
  game.transact(() => {
    main?.text.delete(0, main.text.length);
    main?.text.insert(0, lua);
    if (assets) {
      applyTutorialAssets(game, assets);
    }
  });
  return game;
}
