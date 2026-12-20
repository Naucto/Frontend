import type { LocalRoom } from './LocalRoom';
import type { NetPermissions } from './NetPermissions';
import type { NetHostOptions, NetUi } from './NetUi';
import type { SessionRole } from './SessionTransport';
import type { SharedTableSession } from './SharedTableSession';

type Ready = (session: SharedTableSession | null) => void;

/** Never within the call that asked, as a dialog answers. */
const answer = (onReady: Ready, session: SharedTableSession | null): void => {
  queueMicrotask(() => {
    onReady(session);
  });
};

/**
 * A game's way into a {@link LocalRoom}: `net.host()` and `net.join()` open a session in it at
 * once, with no dialog and no backend. A join made before anyone hosts waits for the host.
 */
export class LocalNetUi implements NetUi {
  private current: SharedTableSession | null = null;
  private stopWaiting: (() => void) | null = null;

  constructor(
    private readonly room: LocalRoom,
    private readonly permissions: NetPermissions,
  ) {}

  /** The session the game is in, whose values are its `net.state`. */
  get session(): SharedTableSession | null {
    return this.current;
  }

  private open(role: SessionRole): SharedTableSession {
    const session = this.room.enter(role, this.permissions);
    this.current = session;
    session.onClosed(() => {
      if (this.current === session) {
        this.current = null;
      }
    });
    return session;
  }

  host(options: NetHostOptions, onReady: Ready): void {
    if (this.room.hosted) {
      answer(onReady, null);
      return;
    }
    this.room.maxPlayers = options.maxPlayers;
    answer(onReady, this.open('host'));
  }

  join(onReady: Ready): void {
    this.stopWaiting?.();
    this.stopWaiting = null;
    if (!this.room.hosted) {
      this.stopWaiting = this.room.whenHosted(() => {
        this.stopWaiting = null;
        this.join(onReady);
      });
      return;
    }
    answer(onReady, this.room.full ? null : this.open('slave'));
  }

  leave(): void {
    this.stopWaiting?.();
    this.stopWaiting = null;
    this.current?.destroy();
  }
}
