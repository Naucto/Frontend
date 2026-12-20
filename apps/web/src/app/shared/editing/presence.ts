import type { PlayerNumber } from '@naucto/engine';
import type { PresenceColour } from '@naucto/ui';

export interface CanvasCursor {
  tab: string;
  /**
   * Which surface inside the tab, where a tab has more than one, so a pointer is drawn only for
   * peers looking at the same one.
   */
  scope?: string;
  x: number;
  y: number;
}

export interface SessionSelection {
  tab: string;
  scope?: string;
  items: string[];
}

export interface SessionView {
  tab: string;
  pane?: string;
  /** What the pane has open, such as `pattern:3`, so the others can mark it in their lists. */
  item?: string;
}

export interface Collaborator {
  clientId: number;
  userId: string;
  /** The number they play under at the game table, while their editor runs a session. */
  player?: PlayerNumber;
  name: string;
  colour: PresenceColour;
  cursor?: CanvasCursor;
  view?: SessionView;
  selection?: SessionSelection;
  isSelf: boolean;
}
