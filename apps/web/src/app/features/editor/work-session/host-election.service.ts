import { inject, Injectable, signal } from '@angular/core';
import { workSessionControllerGetInfo, workSessionControllerKick } from '@naucto/api-client';

import { unwrap } from '../../../core/api/api-errors';
import { AuthStore } from '../../../core/auth/auth.store';
import { type AwarenessState, SessionPresenceService } from './session-presence.service';

/** How long a guest waits for the recorded host to show up in the room before taking over. */
const HOST_PRESENCE_MS = 5000;
/** The longest it waits between two tries, each twice as far from the last while nothing changes. */
const HOST_RETRY_MS = 60_000;

/**
 * Which peer of the room hosts the session, as the server elected it, and the takeover when that
 * peer is gone.
 */
@Injectable()
export class HostElectionService {
  private readonly auth = inject(AuthStore);
  private readonly presence = inject(SessionPresenceService);
  private projectId = '';
  /** Who the server last said hosts — what a departure is compared against. */
  private hostId: string | null = null;
  /** Who joined the session. Anybody signed in since has nothing to tell the server about it. */
  private joinedAs: string | null = null;
  private hostCheck: ReturnType<typeof setTimeout> | null = null;
  private kicking = false;
  /** The recorded host was already seen signed out: the watch asks again, not each move in the room. */
  private toldSignedOut = false;
  /** The tries since the recorded host changed or was last seen. */
  private tries = 0;
  private promoted: () => void = () => undefined;
  private unlisted: () => void = () => undefined;

  /**
   * Whether the server elected this client host: the one peer that writes the document out on the
   * timer, since every peer uploading the same state would be as many copies of it.
   */
  readonly isHost = signal(false);

  /** Tells the server that an account is no longer in the room. It keeps its access to the game. */
  private async kick(userId: string): Promise<void> {
    if (this.auth.userId() === this.joinedAs) {
      await workSessionControllerKick({ path: { id: this.projectId }, body: { userId } });
    }
  }

  private record(hostId: string | null): void {
    if (hostId !== this.hostId) {
      this.hostId = hostId;
      this.toldSignedOut = false;
      this.tries = 0;
    }
  }

  private becomeHost(): void {
    this.record(this.auth.userId());
    this.isHost.set(true);
    this.promoted();
  }

  /**
   * When peers drop, tell the server who is gone, then ask it who hosts now.
   *
   * The server elects a new host only once it knows the old one has left, and a peer that closed
   * its tab told nobody — so the ones still here kick it, and the answer that follows may name one
   * of them. Any collaborator may kick, which is what lets a room outlive its first host.
   */
  async onPeersLeft(gone: AwarenessState[]): Promise<void> {
    if (this.kicking || this.auth.userId() !== this.joinedAs) {
      return;
    }
    this.kicking = true;
    try {
      const me = this.auth.userId();
      const host = this.hostId;
      if (host !== null && host !== me && gone.some((state) => state.userId === host)) {
        await this.kick(host);
      }
      const info = unwrap(await workSessionControllerGetInfo({ path: { id: this.projectId } }));
      this.record(info.hostId);
      if (me !== null && !info.users.includes(me)) {
        this.unlisted();
      }
      if (info.hostId === me && !this.isHost()) {
        this.becomeHost();
      }
      if (this.isHost()) {
        for (const state of gone) {
          if (state.userId !== undefined && state.userId !== me) {
            await this.kick(state.userId);
          }
        }
      }
      if (this.presence.peerCount() === 1) {
        for (const userId of info.users) {
          if (userId !== me) {
            await this.kick(userId);
          }
        }
        if (!this.isHost()) {
          this.becomeHost();
        }
      }
    } catch {
      /* transient */
    } finally {
      this.kicking = false;
      // Whoever was named may be gone too, or signed out, and an answer that never came names nobody.
      if (!this.isHost()) {
        this.watchForAbsentHost();
      }
    }
  }

  /**
   * To be called as the room changes. A host that says it is signed out is still in the room, but
   * nothing it saves is stored any more: for the election, it has left.
   */
  checkHost(): void {
    const host = this.hostId;
    if (host === null || this.isHost()) {
      return;
    }
    const signedOut = this.presence.isSignedOut(host);
    if (signedOut && !this.toldSignedOut) {
      void this.onPeersLeft([{ userId: host }]);
    }
    this.toldSignedOut = signedOut;
  }

  /**
   * Records the host the server named at join. `onPromoted` runs when this client takes over
   * later, after `isHost` has turned true. `onUnlisted` runs when the server has this account out of
   * the session, which another of its tabs does by closing: nobody can be elected who is not in it.
   */
  start(
    projectId: string,
    hostId: string,
    onPromoted: () => void,
    onUnlisted: () => void = () => undefined,
  ): void {
    this.projectId = projectId;
    this.hostId = hostId;
    this.joinedAs = this.auth.userId();
    this.isHost.set(hostId === this.joinedAs);
    this.promoted = onPromoted;
    this.unlisted = onUnlisted;
  }

  stop(): void {
    if (this.hostCheck) {
      clearTimeout(this.hostCheck);
    }
    this.hostCheck = null;
  }

  /**
   * A recorded host that is not in the room is still the server's host, and will not be seen
   * departing: it closed its tab without leaving before this client came, or did not follow the
   * session to its new room.
   */
  watchForAbsentHost(): void {
    this.stop();
    this.hostCheck = setTimeout(
      () => {
        this.hostCheck = null;
        const host = this.hostId;
        if (
          host === null ||
          this.isHost() ||
          this.presence.peerCount() === 0 ||
          this.presence.isPresent(host)
        ) {
          this.tries = 0;
          return;
        }
        this.tries++;
        void this.onPeersLeft([{ userId: host }]);
      },
      Math.min(HOST_PRESENCE_MS * 2 ** this.tries, HOST_RETRY_MS),
    );
  }

  private stepDown(): void {
    this.isHost.set(false);
    this.watchForAbsentHost();
  }

  /**
   * Takes the server's word, given again since the join, on who hosts the session now. `stayed` says
   * that this client was in the room all along, and so that whoever it does not see there is gone: a
   * host then keeps saving until the server has named somebody else, rather than leave it to nobody.
   */
  follow(hostId: string, stayed = false): void {
    if (hostId === this.auth.userId()) {
      if (!this.isHost()) {
        this.becomeHost();
      }
      return;
    }
    this.record(hostId);
    this.tries = 0;
    if (stayed && this.isHost() && !this.presence.isPresent(hostId)) {
      void this.onPeersLeft([{ userId: hostId }]).then(() => {
        if (this.auth.userId() === this.joinedAs && this.hostId !== this.joinedAs) {
          this.stepDown();
        }
      });
      return;
    }
    this.stepDown();
  }
}
