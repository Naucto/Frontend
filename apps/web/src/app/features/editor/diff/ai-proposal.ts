import {
  type ChangeItem,
  encodeState,
  type FileDiff,
  type MergeSide,
  mergeThreeWay,
  type OpenState,
  openState,
  SpritesRenumberedError,
} from '@naucto/engine';
import type * as Y from 'yjs';

/** What the assistant wrote: its draft, and the state of the project it started from. */
export interface AiSave {
  base: string;
  draft: string;
}

/** The open project with only what the assistant changed put into it. */
export interface AiProposal extends OpenState {
  /** The changes, by key or by what holds them, that replace what someone did since. */
  conflicts: ReadonlySet<string>;
  /**
   * Sprites were renumbered since the assistant started, so what each side changed cannot be told
   * apart: the draft stands as it is, and every change of it is a conflict.
   */
  apart: boolean;
}

/**
 * What the assistant offers, against the project as it stands: the changes it made since its base,
 * carried onto `current`. Set against its draft instead, whatever anyone else did meanwhile would
 * read as something the assistant takes out.
 *
 * Where both changed one part, the assistant's is what is offered, and the part is a conflict.
 */
export function proposeOnto(save: AiSave, current: Y.Doc): AiProposal {
  const states = { ...save, latest: encodeState(current) };
  const resolutions: Record<string, MergeSide> = {};
  try {
    for (;;) {
      const { state, conflicts } = mergeThreeWay(states, resolutions);
      if (state !== null) {
        return { ...openState(state), conflicts: new Set(Object.keys(resolutions)), apart: false };
      }
      // A conflict settled can make another: each turn settles at least one more.
      for (const conflict of conflicts) {
        resolutions[conflict.key] = 'draft';
      }
    }
  } catch (error) {
    if (!(error instanceof SpritesRenumberedError)) {
      throw error;
    }
    return { ...openState(save.draft), conflicts: new Set(), apart: true };
  }
}

export const isConflict = (proposal: AiProposal | null, item: ChangeItem): boolean =>
  proposal !== null &&
  (proposal.apart || proposal.conflicts.has(item.key) || proposal.conflicts.has(item.container));

/**
 * What a change says, to tell whether a key still names the change that was decided once the
 * assistant wrote again.
 */
export function signatureOf(
  item: ChangeItem,
  files: ReadonlyMap<string, FileDiff>,
  after: OpenState['game'],
): string {
  const plain = (value: unknown): string =>
    JSON.stringify(value, (_, held: unknown) =>
      ArrayBuffer.isView(held) ? Array.from(held as Uint8Array) : held,
    );
  switch (item.type) {
    case 'code-hunk': {
      const rows = files.get(item.fileId)?.rows.slice(item.hunk.start, item.hunk.end) ?? [];
      return plain(rows.map((row) => [row.left?.text, row.right?.text]));
    }
    case 'sheet':
    case 'map': {
      const held = (item.type === 'sheet' ? after.sheets : after.maps).find(
        (each) => each.id === item.id,
      );
      return plain([
        item.kind,
        item.name,
        held && [held.width, held.height, 'pixels' in held ? held.pixels : held.tiles],
        held && 'flags' in held ? held.flags : null,
      ]);
    }
    default:
      return plain(item);
  }
}
