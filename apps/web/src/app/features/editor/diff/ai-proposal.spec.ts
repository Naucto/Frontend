import { computeChanges, EditableGame, encodeState, fileDiffs, openState } from '@naucto/engine';
import * as Y from 'yjs';

import { isConflict, proposeOnto, signatureOf } from './ai-proposal';

const edited = (state: string, change: (game: EditableGame) => void): string => {
  const open = openState(state);
  change(open.game);
  const saved = open.save();
  open.close();
  return saved;
};
const docOf = (state: string): Y.Doc => {
  const doc = new Y.Doc();
  Y.applyUpdate(
    doc,
    Uint8Array.from(atob(state), (char) => char.charCodeAt(0)),
  );
  return doc;
};
const base = ((): string => {
  const doc = new Y.Doc();
  const game = new EditableGame(doc);
  game.seedDefaults();
  game.setFileText('main', 'a = 1\nb = 2\nc = 3');
  return encodeState(doc);
})();

describe('proposeOnto', () => {
  it('never offers to remove what someone else added since', () => {
    const draft = edited(base, (game) => game.sheets[0]?.setPixel(9, 1, 4));
    const current = docOf(
      edited(base, (game) => {
        game.setFileText('main', 'a = 1\nb = 2\nc = 3\nfunction jump() end');
        game.addFile('enemy', 'hp = 3', 'enemy');
      }),
    );
    const proposal = proposeOnto({ base, draft }, current);
    const items = computeChanges(new EditableGame(current), proposal.game);
    expect(items.map((item) => item.type)).toEqual(['sheet-cell']);
    expect(items.some((item) => isConflict(proposal, item))).toBe(false);
    expect(proposal.game.files.map((file) => file.id)).toContain('enemy');
  });

  it('marks what both changed, and offers what the assistant made of it', () => {
    const draft = edited(base, (game) => {
      game.setFileText('main', 'a = 1\nb = 20\nc = 3');
      game.sheets[0]?.setPixel(9, 1, 4);
    });
    const current = docOf(
      edited(base, (game) => {
        game.setFileText('main', 'a = 1\nb = 30\nc = 3');
      }),
    );
    const proposal = proposeOnto({ base, draft }, current);
    const items = computeChanges(new EditableGame(current), proposal.game);
    const conflicts = items.filter((item) => isConflict(proposal, item));
    expect(conflicts.map((item) => item.type)).toEqual(['code-hunk']);
    expect(items).toHaveLength(2);
    expect(proposal.game.files.find((file) => file.id === 'main')?.text.toString()).toContain('20');
  });

  it('does not offer again what is already in the project', () => {
    const draft = edited(base, (game) => game.sheets[0]?.setPixel(9, 1, 4));
    const proposal = proposeOnto({ base, draft }, docOf(draft));
    expect(computeChanges(openState(draft).game, proposal.game)).toEqual([]);
  });

  it('makes everything a conflict once sprites were renumbered', () => {
    const draft = edited(base, (game) => game.sheets[0]?.setPixel(9, 1, 4));
    const current = docOf(
      edited(base, (game) => {
        const first = game.sheets[0];
        if (first) {
          game.addSheet('second', 64, 64, 'second');
          game.resizeSheet(first.id, first.width / 2, first.height);
        }
      }),
    );
    const proposal = proposeOnto({ base, draft }, current);
    const items = computeChanges(new EditableGame(current), proposal.game);
    expect(proposal.apart).toBe(true);
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => isConflict(proposal, item))).toBe(true);
  });
});

describe('signatureOf', () => {
  it('tells one hunk from another under the same key', () => {
    const before = openState(base).game;
    const sign = (text: string): string | null => {
      const after = openState(edited(base, (game) => game.setFileText('main', text))).game;
      const item = computeChanges(before, after)[0];
      return item ? signatureOf(item, fileDiffs(before, after), after) : null;
    };
    expect(sign('a = 1\nb = 5\nc = 3')).not.toBe(sign('a = 1\nb = 6\nc = 3'));
    expect(sign('a = 1\nb = 5\nc = 3')).toBe(sign('a = 1\nb = 5\nc = 3'));
  });
});
