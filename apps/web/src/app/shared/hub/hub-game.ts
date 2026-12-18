import { formatCompact } from '@naucto/ui';

import type { DiskStyle } from '../game-card/disk-style';

/** What the hub's pieces show of a game, under the names the API gives a game's fields. */
export interface HubGame {
  id: string;
  name: string;
  shortDesc: string;
  tags: readonly string[];
  viewCount: number;
  likes: number;
  commentCount?: number;
  creator: { id: string; username: string };
  coverUrl?: string | null;
  /** A short silent recording of the game being played. */
  clipUrl?: string | null;
  /** How its author dressed the disk; without it the disk keeps a plastic of its own. */
  disk?: DiskStyle | null;
  /** Since when moderation withholds it. Only its owner's own shelves are handed such a game. */
  hiddenAt?: string | null;
}

/** The template's translate function, as `*transloco="let t"` hands it over. */
type Translate = (key: string, params?: Record<string, unknown>) => string;

/**
 * What a screen reader calls a game's disk: its name first, then what the disk shows of it (who
 * made it, its likes, its comments when it shows them, the Hidden chip). Transloco has no plural
 * rule, so a count of one takes a key of its own.
 *
 * The name and the author are joined here, never handed to Transloco as parameters: it reads its
 * output again after each substitution, so a name holding `{{name}}` would be substituted forever.
 */
export function diskLabel(translate: Translate, game: HubGame): string {
  const parts = [
    game.name,
    `${translate('games.disk.by')} ${game.creator.username}`,
    game.likes === 1
      ? translate('games.disk.likes.one')
      : translate('games.disk.likes.other', { n: formatCompact(game.likes) }),
  ];
  const commentCount = game.commentCount ?? null;
  if (commentCount !== null) {
    parts.push(
      commentCount === 1
        ? translate('games.disk.comments.one')
        : translate('games.disk.comments.other', { n: formatCompact(commentCount) }),
    );
  }
  if (game.hiddenAt) {
    parts.push(translate('games.disk.hidden'));
  }
  return parts.join(', ');
}

export interface SessionPlayer {
  /** Who they are across the app, which is what their colour is drawn from. */
  id: string;
  username: string;
  /** What they are called, when it is not their username. */
  nickname?: string;
}

/** A game being played that still has room, or that the viewer is in. */
export interface HubSession {
  sessionUuid: string;
  startedAt: string;
  projectId: string;
  projectName: string;
  coverUrl: string | null;
  /** How the game's author dressed its disk; without it the disk keeps a plastic of its own. */
  disk?: DiskStyle | null;
  hostUsername: string;
  /** Who is in, host first; a crowded session names only its first players. */
  roster: readonly SessionPlayer[];
  playerCount: number;
  /** How many it holds, players included. */
  maxPlayers: number;
}
