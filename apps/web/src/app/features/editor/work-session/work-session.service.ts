import {
  computed,
  DestroyRef,
  effect,
  inject,
  Injectable,
  Injector,
  signal,
  untracked,
} from '@angular/core';
import { toObservable } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import {
  type JoinWorkSessionDto,
  projectContentControllerFetchProjectContent,
  projectContentControllerGetVersions,
  projectContentControllerSaveCheckpoint,
  projectContentControllerSaveProjectContent,
  projectControllerFindOne,
  type ProjectExResponseDto,
  type WebRtcOfferDto,
  workSessionControllerJoin,
  workSessionControllerLeave,
} from '@naucto/api-client';
import {
  applyTutorialAssets,
  EditableGame,
  GAME_SCHEMA_VERSION,
  isFromFutureSchema,
  KEYS,
  migrateGame,
  MIGRATION_ORIGIN,
  type MigrationWarning,
  needsMigration,
} from '@naucto/engine';
import { filter, firstValueFrom } from 'rxjs';
import { type Awareness, removeAwarenessStates } from 'y-protocols/awareness';
import { type SignalingConn, WebrtcProvider } from 'y-webrtc';
import * as Y from 'yjs';

import { ANSWER_MS } from '../../../core/api/answered-within';
import { ApiError, unwrap } from '../../../core/api/api-errors';
import { AuthStore } from '../../../core/auth/auth.store';
import { AppConfigService } from '../../../core/config/app-config';
import { CrashReporter } from '../../../core/reports/crash-reporter.service';
import { readJson, remove, STORAGE_KEYS, writeJson } from '../../../core/storage/local-storage';
import { type GameSeed, SEED_KEY } from '../../../shared/docs/seed-new-game';
import { EditorModeService } from '../../../shared/editing/editor-mode.service';
import { PeopleReload } from '../../../shared/friends/people-reload.service';
import { StaffPreviewService } from '../../../shared/moderation/staff-preview.service';
import { EditorUiStore } from '../state/editor-ui.store';
import { BlockedInside, type Pass } from './blocked-inside.service';
import { HostElectionService } from './host-election.service';
import { SessionPresenceService } from './session-presence.service';
import {
  LOAD_ORIGIN,
  NewerGame,
  type SavedSession,
  type SessionProject,
  SessionSaveService,
  UnreadableGame,
} from './session-save.service';

export type SessionStatus = 'joining' | 'loading' | 'upgrading' | 'ready' | 'error' | 'closed';

/** What `keepHere` leaves for the next opening. */
interface Unsent {
  projectId: string;
  userId: string | null;
  update: number[];
}

/** How long a session whose place could not be confirmed waits before it asks again. */
const CONFIRM_RETRY_MS = 5000;

/** The statuses of a session still being opened, when what is written is the load's and no edit. */
const OPENING: readonly SessionStatus[] = ['joining', 'loading', 'upgrading'];

/**
 * Whose game a session loaded once shows: someone else's, read as staff through the preview
 * routes, or the reader's own, read through the ordinary ones while their account is suspended.
 */
export type PreviewKind = 'staff' | 'own';

/**
 * One session on one project, opened the way the account may have it. A collaborator gets the
 * live one: it joins the work session, loads and migrates the game document, connects y-webrtc,
 * and opens and closes the saving, host election and presence that ride on it. Anyone who may
 * only look gets the last save, loaded once, with the editor's mode held to read-only. Provided
 * by the editor shell so all tabs share it; closing the shell leaves the session.
 */
@Injectable()
export class WorkSessionService implements SavedSession {
  private readonly auth = inject(AuthStore);
  private readonly config = inject(AppConfigService);
  private readonly i18n = inject(TranslocoService);
  private readonly saves = inject(SessionSaveService);
  private readonly election = inject(HostElectionService);
  private readonly presence = inject(SessionPresenceService);
  private readonly previews = inject(StaffPreviewService);
  private readonly mode = inject(EditorModeService);
  private readonly crashes = inject(CrashReporter);
  private readonly people = inject(PeopleReload);
  private readonly blocked = inject(BlockedInside);
  private readonly ui = inject(EditorUiStore);
  private readonly router = inject(Router);
  private readonly injector = inject(Injector);

  readonly status = signal<SessionStatus>('joining');
  readonly error = signal<string | null>(null);
  readonly ready = computed(() => this.status() === 'ready');
  readonly project = signal<SessionProject | null>(null);
  /**
   * Whose game was loaded once to be looked at, or null for a live session. A game looked at
   * joins no work session and connects no peer, and nothing of it is saved. It is about how the
   * session was opened; whether an editor may write is the mode's to say.
   */
  readonly preview = signal<PreviewKind | null>(null);
  private readonly opener = this.auth.userId();
  readonly foreign = computed(() => {
    const reader = this.auth.userId();
    return reader !== null && reader !== this.opener;
  });
  readonly away = signal(false);

  readonly doc = new Y.Doc();
  /**
   * The gate is open while the session opens: loading seeds what the document lacks, which is
   * nobody's edit. Once it is open the mode decides.
   */
  readonly game = new EditableGame(
    this.doc,
    () => OPENING.includes(this.status()) || this.mode.canWrite(),
  );

  private provider: WebrtcProvider | null = null;
  private projectId = '';
  private closing = false;
  /** Whether the server was asked for a place in the session, which closing then gives back. */
  private joined = false;
  private confirming: Promise<void> = Promise.resolve();
  private dropping: Promise<void> = Promise.resolve();
  /** What the document held when this client last left the session. */
  private leftWith: Uint8Array | null = null;
  /** The server's list of saves when the document last held the newest; null when it is not known. */
  private savesHeld: Promise<string | null> = Promise.resolve(null);
  private confirmRetry: ReturnType<typeof setTimeout> | null = null;
  /** Set while a guest waits for the host's upgrade; settles that wait without it. */
  private stopWaitingForSchema: (() => void) | null = null;
  /**
   * What the upgrade this client ran could not rewrite, each on the line it left, for the editor
   * to point at. Only the client that ran it knows; the others open a document already upgraded.
   */
  readonly migrationWarnings = signal<readonly MigrationWarning[]>([]);
  /** On the project, as its creator or one of its collaborators — not merely in the room. */
  readonly isCollaborator = computed(() => {
    const me = this.auth.userId();
    const project = this.project();
    return (
      this.preview() === null &&
      me !== null &&
      !!project &&
      (project.creator.id === me ||
        project.collaborators.some((collaborator) => collaborator.id === me))
    );
  });

  /**
   * A local write that reaches the document while the mode does not write went round the gate
   * and the controls both. Nothing can take it back, so it is reported as a fault of the app:
   * the gate's tests cannot see a write made on a Yjs type directly.
   */
  private readonly reportStrayWrite = (
    _update: Uint8Array,
    origin: unknown,
    _doc: Y.Doc,
    transaction: Y.Transaction,
  ): void => {
    if (
      transaction.local &&
      origin !== LOAD_ORIGIN &&
      origin !== MIGRATION_ORIGIN &&
      this.ready() &&
      !this.mode.canWrite()
    ) {
      this.crashes.report(
        'web',
        new Error(`The game document was written in ${this.mode.mode()} mode`),
      );
    }
  };

  constructor() {
    this.saves.attach(this);
    this.doc.on('update', this.reportStrayWrite);
    // A block made in another tab has the project read again, as every screen with people on it is.
    // A refusal here closes nothing: whether the session goes on is never this read's to say.
    const runs = this.people.runs();
    effect(() => {
      if (
        this.people.runs() !== runs &&
        untracked(() => this.isCollaborator() && !this.foreign())
      ) {
        untracked(() => this.saves.refreshProject()).catch(() => undefined);
      }
    });
    effect(() => {
      const blocked = this.project()?.blockedMembers;
      if (!blocked?.length || !this.presence.awareness() || !this.blocked.watched()) {
        return;
      }
      const here = new Set(this.presence.collaborators().map(({ userId }) => userId));
      untracked(() => {
        this.blocked.tell(blocked.filter(({ id }) => here.has(id)));
      });
    });
    // Known to be signed out, and not merely renewing: the account is forgotten only once refused.
    effect(() => {
      const signedOut = this.auth.userId() === null;
      if (!this.ready() || this.preview()) {
        return;
      }
      untracked(() => {
        if (signedOut) {
          void this.stepOut();
        } else if (this.away()) {
          // Sent before the sign-out and still on its way, it would land over what is saved from now on.
          this.dropping = this.saves.dropSending();
          this.confirmPlace();
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      void this.close();
    });
  }

  /** Closed, ended by the server, or somebody else's now: nothing may be opened or revived any more. */
  private over(): boolean {
    return this.closing || this.status() === 'error' || this.foreign();
  }

  /** Gives back the place in the session, unless it would be somebody else's that is given back. */
  private async leave(keepalive = false): Promise<void> {
    if (!this.foreign()) {
      await workSessionControllerLeave({ path: { id: this.projectId }, keepalive });
    }
  }

  get id(): string {
    return this.projectId;
  }

  /** The project a game run from here may host or join a session on. None for a game looked at. */
  get playProjectId(): string | null {
    return this.preview() ? null : this.projectId;
  }

  get myUserId(): string | null {
    return this.auth.userId();
  }

  get displayName(): string {
    return this.auth.displayName();
  }

  /** The document as the server stores it: one update, encoded for upload. */
  snapshot(): Blob {
    return new Blob([Y.encodeStateAsUpdate(this.doc) as BlobPart], {
      type: 'application/octet-stream',
    });
  }

  private readonly onAwarenessChange = (changes: {
    added: number[];
    updated: number[];
    removed: number[];
  }): void => {
    const gone = this.presence.refresh(changes.removed);
    if (gone.length) {
      void this.election.onPeersLeft(gone);
    }
  };

  private readonly onSignalingConnect = (): void => {
    this.confirmPlace();
  };

  /** Cut off, this client no longer hears of whoever comes, saves and leaves. */
  private readonly onSignalingLost = (): void => {
    this.saves.fallBehind();
  };

  /** Joins a room's peers, over the awareness given or a new one, and returns that awareness. */
  private enterRoom(roomId: string, offer: WebRtcOfferDto, awareness?: Awareness): Awareness {
    const provider = new WebrtcProvider(roomId, this.doc, {
      signaling: offer.signaling.map((url) => this.config.reachable(url)),
      peerOpts: offer.peerOpts,
      maxConns: offer.maxConns,
      ...(awareness ? { awareness } : {}),
    });
    this.provider = provider;
    for (const conn of provider.signalingConns as SignalingConn[]) {
      conn.on('connect', this.onSignalingConnect);
      conn.on('disconnect', this.onSignalingLost);
    }
    // The room may have been closed between the join that named it and now. A connection still to
    // be made asks once it is; one that y-webrtc kept from an earlier room will not say anything.
    if ((provider.signalingConns as SignalingConn[]).some((conn) => conn.connected)) {
      this.confirmPlace();
    }
    return provider.awareness;
  }

  /** Lets go of the room and of every peer in it. */
  private leaveRoom(): void {
    const provider = this.provider;
    if (!provider) {
      return;
    }
    this.provider = null;
    provider.awareness.off('change', this.onAwarenessChange);
    for (const conn of provider.signalingConns as SignalingConn[]) {
      conn.off('connect', this.onSignalingConnect);
      conn.off('disconnect', this.onSignalingLost);
    }
    provider.destroy();
  }

  /**
   * Leaves without the goodbye y-webrtc sends the room. The others are changing rooms at the same
   * moment, and one that saw this client depart would take it, or whoever it does not see yet in
   * the new room, out of the session.
   */
  private slipOut(): void {
    this.provider?.room?.webrtcConns.forEach((peer) => {
      peer.destroy();
    });
    this.leaveRoom();
  }

  /**
   * Leaves the room by `go` and stays in the editor, alone.
   *
   * The awareness is kept, because the code editor is built on it: a new one would cost the reader
   * their caret and their undo. Whoever was in the room is forgotten, and comes back by joining the
   * next one.
   */
  private async withdraw(go: () => void): Promise<Awareness | null> {
    const left = this.provider;
    if (!left) {
      return null;
    }
    const { awareness } = left;
    const mine = awareness.getLocalState();
    go();
    // y-webrtc closes the room, and clears this client's own state, once the key has resolved.
    await left.key;
    if (this.closing || this.status() === 'error') {
      return null;
    }
    const others = [...awareness.getStates().keys()].filter((id) => id !== awareness.clientID);
    removeAwarenessStates(awareness, others, 'room left');
    // It remembers how far it had heard each of them, and would take one met again for old news.
    for (const id of others) {
      awareness.meta.delete(id);
    }
    awareness.setLocalState(mine);
    this.presence.refresh(others);
    return awareness;
  }

  /** Goes on in the room the server moved the session to, with the peers it let in. */
  private async changeRoom(roomId: string, offer: WebRtcOfferDto): Promise<void> {
    const awareness = await this.withdraw(() => {
      this.slipOut();
    });
    if (awareness && !this.over()) {
      this.enterRoom(roomId, offer, awareness);
      awareness.on('change', this.onAwarenessChange);
    }
  }

  /**
   * Signed out, this client leaves the room as one that closes its tab does, goodbye included: the
   * others see one person leave, and one of them takes the hosting over. What was not saved stays
   * here, and nothing more comes in or goes out until `stepBackIn`.
   */
  private async stepOut(): Promise<void> {
    this.away.set(true);
    this.leftWith = Y.encodeStateVector(this.doc);
    this.saves.stepOut(this.presence.peerCount() > 1);
    await this.withdraw(() => {
      this.leaveRoom();
    });
  }

  /**
   * Back in as the same person. Others may have worked, saved and left meanwhile: what the server
   * holds is on screen before anything is sent.
   */
  private async stepBackIn(): Promise<void> {
    await this.dropping;
    const session = await this.join();
    await this.saves.catchUp().catch((error: unknown) => {
      // The next save has its own way out of it; the person is not kept out for that.
      if (!this.saves.givenUpReading()) {
        throw error;
      }
    });
    const awareness = this.presence.awareness();
    if (this.closing) {
      // As in `openLive`: the leave `close` sent may have reached the server before this join.
      await this.leave().catch(() => undefined);
    }
    if (this.over() || this.auth.userId() === null || !awareness) {
      return;
    }
    this.enterRoom(session.roomId, session.webrtcOffer, awareness);
    awareness.on('change', this.onAwarenessChange);
    this.away.set(false);
    this.election.follow(session.hostId);
    if (this.saves.dirty()) {
      void this.saves.save().catch(() => undefined);
    }
  }

  /** Ends the live session of an account the server no longer lets in. */
  private end(reason: string): void {
    this.election.stop();
    this.saves.stop();
    this.saves.dirty.set(false);
    this.presence.disconnect();
    this.slipOut();
    this.error.set(reason);
    this.status.set('error');
  }

  /** Asks for the place in the session, never for so long that nothing asks again. */
  private async join(): Promise<JoinWorkSessionDto> {
    return unwrap(
      await workSessionControllerJoin({
        path: { id: this.projectId },
        signal: AbortSignal.timeout(ANSWER_MS),
      }),
    );
  }

  /**
   * Asks the server whether this account still has its place, and in which room.
   *
   * Nothing the server does cuts a channel between two peers. When it takes someone out of the
   * project it closes the signaling of everybody instead, and names a new room to those it still
   * lets in: leaving the old one is how each of them stops hearing the one who was removed.
   */
  private async askForPlace(): Promise<void> {
    if (this.over() || (this.away() ? this.auth.userId() === null : !this.provider)) {
      return;
    }
    try {
      if (this.away()) {
        await this.stepBackIn();
        return;
      }
      const session = await this.join();
      if (this.closing) {
        // As in `openLive`: the leave `close` sent may have reached the server before this join.
        await this.leave().catch(() => undefined);
        return;
      }
      // Signed out while it was asked.
      if (this.away()) {
        return;
      }
      this.election.follow(session.hostId);
      if (session.roomId !== this.provider?.roomName) {
        await this.changeRoom(session.roomId, session.webrtcOffer);
      }
    } catch (error) {
      if (this.over()) {
        return;
      }
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
        this.end(error.message);
        return;
      }
      // Neither yes nor no: the server is restarting, out of reach, or the session has expired.
      this.confirmRetry = setTimeout(() => {
        this.confirmPlace();
      }, CONFIRM_RETRY_MS);
    }
  }

  /** One question at a time, so an older answer never moves the session back. */
  private confirmPlace(): void {
    if (this.confirmRetry) {
      clearTimeout(this.confirmRetry);
      this.confirmRetry = null;
    }
    this.confirming = this.confirming.then(() => this.askForPlace());
  }

  /** Joins the room's peers and starts telling them who this client is. */
  private connect(roomId: string, offer: WebRtcOfferDto): void {
    const awareness = this.enterRoom(roomId, offer);
    this.presence.connect(awareness);
    awareness.on('change', this.onAwarenessChange);
    if (!this.election.isHost()) {
      this.election.watchForAbsentHost();
    }
  }

  /** Code and assets a docs page left for the new game; both go in once, in one transaction. */
  private applySeedCode(saved: boolean): void {
    const key = `${SEED_KEY}.${this.projectId}`;
    const json = sessionStorage.getItem(key);
    if (!json) {
      return;
    }
    sessionStorage.removeItem(key);
    const seed = JSON.parse(json) as GameSeed;
    // A seed is left for a game that has never been saved; any other game it would overwrite.
    if (saved) {
      return;
    }
    const entry = this.game.entryFile;
    if (!entry) {
      return;
    }
    this.game.transact(() => {
      entry.text.delete(0, entry.text.length);
      entry.text.insert(0, seed.code);
      if (seed.assets) {
        applyTutorialAssets(this.game, seed.assets);
      }
    });
  }

  private seedMeta(details: ProjectExResponseDto): void {
    const set = (key: string, value: string): void => {
      const text = this.doc.getText(key);
      if (!value || text.toString() === value) {
        return;
      }
      // A host's save writes the document's fields to the server, so the two disagree at open only
      // where the server renamed the game, as it does for a fork, or refused what the document held.
      if (text.length === 0 || this.election.isHost()) {
        text.delete(0, text.length);
        text.insert(0, value);
      }
    };
    this.doc.transact(() => {
      set(KEYS.projectName, details.name);
      set(KEYS.shortDescription, details.shortDesc ?? '');
      set(KEYS.longDescription, details.longDesc ?? '');
      set(KEYS.projectTags, JSON.stringify(details.tags ?? []));
    }, LOAD_ORIGIN);
  }

  private waitForSchema(): Promise<void> {
    return new Promise((resolve) => {
      const meta = this.doc.getMap('game.meta');
      // Against the current schema, not merely against "a number": on a document one schema behind,
      // any-number is true from the start, so a peer would sail past this and start editing the old
      // shape while the host is still bringing it forward.
      const check = (): void => {
        const version = meta.get('schemaVersion');
        if (typeof version === 'number' && version >= GAME_SCHEMA_VERSION) {
          this.stopWaitingForSchema?.();
        }
      };
      this.stopWaitingForSchema = () => {
        meta.unobserve(check);
        this.stopWaitingForSchema = null;
        resolve();
      };
      meta.observe(check);
      check();
    });
  }

  /**
   * Asks the browser to confirm leaving while the host holds edits the server has not seen, or
   * anybody out of the session some that no one else has.
   */
  onBeforeUnload(event: BeforeUnloadEvent): void {
    const atRisk = this.away()
      ? this.saves.holdsAlone()
      : this.election.isHost() && this.saves.dirty();
    if (!this.preview() && atRisk) {
      event.preventDefault();
    }
  }

  /** Back on the page after a while elsewhere: what was saved meanwhile is read before they type. */
  onReturn(): void {
    if (document.visibilityState === 'visible') {
      this.saves.readAhead();
    }
  }

  onPageHide(event: PageTransitionEvent): void {
    if (this.preview()) {
      return;
    }
    if (this.joined) {
      this.blocked.pause();
    }
    if (this.election.isHost() && this.saves.dirty()) {
      this.saves.saveGoingAway();
    }
    // A tab that is gone for good must stop being the recorded host, or no one else is elected.
    if (!event.persisted && this.projectId && this.status() === 'ready') {
      void this.leave(true);
    }
  }

  /** The game file as its collaborators read it, or null when nothing was saved yet. */
  private async ownContent(projectId: string, signal?: AbortSignal): Promise<Uint8Array | null> {
    const blob = unwrap(
      await projectContentControllerFetchProjectContent({
        path: { id: projectId },
        parseAs: 'blob',
        signal,
      }),
    ) as Blob | undefined;
    return blob && blob.size > 0 ? new Uint8Array(await blob.arrayBuffer()) : null;
  }

  /**
   * What the server has stored of the game and when, in a few bytes: the same twice, nobody stored
   * anything in between. Null when it cannot say, and the game itself is read.
   */
  private async listSaves(signal = AbortSignal.timeout(ANSWER_MS)): Promise<string | null> {
    const { data } = await projectContentControllerGetVersions({
      path: { id: this.projectId },
      signal,
    });
    return data ? JSON.stringify(data) : null;
  }

  noteStored(): void {
    this.savesHeld = this.listSaves();
  }

  async mergeStored(limit: AbortSignal): Promise<void> {
    const saves = await this.listSaves(limit);
    if (saves !== null && saves === (await this.savesHeld)) {
      return;
    }
    const stored = await this.ownContent(this.projectId, limit);
    if (!stored || this.status() === 'closed') {
      return;
    }
    const seen = new Y.Doc();
    try {
      Y.applyUpdate(seen, stored);
    } catch {
      throw new UnreadableGame(stored);
    }
    if (isFromFutureSchema(seen)) {
      throw new NewerGame(this.i18n.translate('editor.tooNew'));
    }
    Y.applyUpdate(this.doc, stored, LOAD_ORIGIN);
    // Listed before it was read, so that a save made in between is seen the next time.
    this.savesHeld = Promise.resolve(saves);
  }

  keepHere(): void {
    const update = Y.encodeStateAsUpdate(this.doc, this.leftWith ?? undefined);
    writeJson(STORAGE_KEYS.editorUnsent, {
      projectId: this.projectId,
      userId: this.opener,
      update: [...update],
    } satisfies Unsent);
  }

  /** Puts back what this browser kept of the game for this person, as edits still to be saved. */
  private takeBack(): void {
    const kept = readJson<Unsent | null>(STORAGE_KEYS.editorUnsent, null);
    if (kept?.projectId === this.projectId && kept.userId === this.opener) {
      Y.applyUpdate(this.doc, new Uint8Array(kept.update));
      remove(STORAGE_KEYS.editorUnsent);
    }
  }

  async keepAside(bytes: Uint8Array): Promise<void> {
    unwrap(
      await projectContentControllerSaveCheckpoint({
        path: { id: this.projectId, name: this.i18n.translate('editor.game.unreadableVersion') },
        body: { file: new Blob([bytes as BlobPart], { type: 'application/octet-stream' }) },
      }),
    );
  }

  /**
   * Joins the session, then loads, connects, upgrades and seeds the document one step at a time.
   *
   * The session can be over during any wait, and a step that ran after that would revive what
   * was taken down, so the one check for it sits between the steps rather than inside each.
   */
  private async openLive(projectId: string, details: ProjectExResponseDto): Promise<void> {
    this.joined = true;
    const session = await this.join();
    if (this.closing) {
      // Closed while the join was in flight, so the leave `close` sent may have reached the
      // server before it.
      await this.leave().catch(() => undefined);
      return;
    }
    this.election.start(projectId, session.hostId, () => {
      if (needsMigration(this.doc)) {
        this.migrationWarnings.set(migrateGame(this.doc).warnings);
      }
      this.saves.startAutosave();
      // The host before may have saved what never reached this client.
      this.saves.fallBehind();
      // What was written before had no one else to save it.
      if (this.saves.dirty()) {
        void this.saves.save().catch(() => undefined);
      }
    });

    let bytes: Uint8Array | null = null;
    const steps: (() => unknown)[] = [
      async () => {
        this.status.set('loading');
        this.savesHeld = this.listSaves();
        await this.savesHeld;
        bytes = await this.ownContent(projectId);
      },
      () => {
        if (bytes) {
          Y.applyUpdate(this.doc, bytes, LOAD_ORIGIN);
        }
        if (isFromFutureSchema(this.doc)) {
          throw new Error(this.i18n.translate('editor.tooNew'));
        }
      },
      () => {
        this.connect(session.roomId, session.webrtcOffer);
      },
      async () => {
        if (!needsMigration(this.doc)) {
          return;
        }
        if (this.election.isHost()) {
          this.migrationWarnings.set(migrateGame(this.doc).warnings);
        } else {
          this.status.set('upgrading');
          await this.waitForSchema();
        }
      },
      () => {
        this.game.seedDefaults();
        if (this.election.isHost()) {
          this.applySeedCode(bytes !== null);
        }
        this.seedMeta(details);
        this.takeBack();
      },
      async () => {
        this.saves.dirty.set(false);
        this.status.set('ready');
        if (this.election.isHost()) {
          // Refused, the game is open all the same: it is marked unsaved, and sent again.
          await this.saves.save().catch(() => {
            this.saves.dirty.set(true);
          });
        }
      },
      () => {
        if (this.election.isHost()) {
          this.saves.startAutosave();
        }
      },
    ];
    for (const step of steps) {
      await step();
      if (this.over()) {
        return;
      }
    }
  }

  /**
   * Opens the game to look at and nothing more: two reads, then a local copy of the document,
   * with the mode held to read-only.
   *
   * It joins no work session, elects no host, connects no peer and starts no save. An older
   * document is brought forward in this copy alone. Every request it makes is a GET, and no
   * request follows it: that is what lets staff open someone's draft, and a suspended account its
   * own game, without either of them changing anything.
   */
  private async openPreview(projectId: string, kind: PreviewKind): Promise<void> {
    this.preview.set(kind);
    this.mode.impose('read-only');
    this.status.set('loading');
    const [bytes, details] = await Promise.all([
      kind === 'staff' ? this.previews.content(projectId) : this.ownContent(projectId),
      kind === 'staff'
        ? this.previews.project(projectId)
        : projectControllerFindOne({ path: { id: projectId } }).then(unwrap),
    ]);
    if (this.closing) {
      return;
    }
    if (bytes) {
      Y.applyUpdate(this.doc, bytes, LOAD_ORIGIN);
    }
    if (isFromFutureSchema(this.doc)) {
      throw new Error(this.i18n.translate('editor.tooNew'));
    }
    if (needsMigration(this.doc)) {
      this.migrationWarnings.set(migrateGame(this.doc).warnings);
    }
    this.game.seedDefaults();
    this.project.set(details);
    this.seedMeta(details);
    this.saves.dirty.set(false);
    this.status.set('ready');
  }

  /**
   * Saves what a docs page left for a game made in a window too narrow to open it: the page sends
   * its reader to a computer to go on with it. The game was just made, so nobody else is on it.
   */
  private async saveSeed(projectId: string, details: ProjectExResponseDto): Promise<void> {
    if (
      !sessionStorage.getItem(`${SEED_KEY}.${projectId}`) ||
      (await this.ownContent(projectId)) ||
      this.over()
    ) {
      return;
    }
    this.game.seedDefaults();
    this.applySeedCode(false);
    this.seedMeta(details);
    // Not saved, it stays in the document, which is written out once the session is live.
    await projectContentControllerSaveProjectContent({
      path: { id: projectId },
      body: { file: this.snapshot() },
    });
  }

  /**
   * Opens a project the account is not suspended from, once `pass` says that nobody it blocked is
   * inside or that it goes in all the same. Without one the question is asked here.
   *
   * Nothing joins while the window is too narrow for the editor: a page that only says so would
   * show its reader to the others as someone at work. Widened, it starts over, since whoever is
   * inside may have changed.
   */
  private async openAsCollaborator(projectId: string, pass: Pass | null): Promise<void> {
    let details = pass?.project;
    if (!details) {
      const asked = await projectControllerFindOne({ path: { id: projectId } });
      if (this.over()) {
        return;
      }
      if (asked.response?.status === 403 && this.auth.isStaff()) {
        await this.openPreview(projectId, 'staff');
        return;
      }
      details = unwrap(asked);
    }
    this.project.set(details);
    if (this.ui.tooNarrow()) {
      this.blocked.leave();
      // Refused, it is for the live opening to try again.
      await this.saveSeed(projectId, details).catch(() => undefined);
      await firstValueFrom(
        toObservable(this.ui.tooNarrow, { injector: this.injector }).pipe(
          filter((tooNarrow) => !tooNarrow),
        ),
      );
      await this.openAsCollaborator(projectId, null);
      return;
    }
    if (pass) {
      this.blocked.enter(projectId, pass.told);
      await this.openLive(projectId, details);
      return;
    }
    const answer = await this.blocked.ask(details, () => !this.closing);
    if (this.over() || answer === 'away') {
      return;
    }
    if (answer === 'back') {
      // In place of this address, which would only ask again on the way back.
      await this.router.navigate(['/games'], { replaceUrl: true });
      return;
    }
    await this.openAsCollaborator(projectId, answer);
  }

  /**
   * Opens the project the way the account may have it, and decides that alone. A suspended
   * account looks at the game. Otherwise the project is asked for as its collaborators read it:
   * answered, the account is one and gets the live session; refused, a staff member looks at
   * the game and anyone else is told it cannot be opened.
   */
  async open(projectId: string): Promise<void> {
    this.projectId = projectId;
    const pass = this.blocked.takePass(projectId);
    try {
      if (this.auth.suspension()) {
        await this.openPreview(projectId, 'own');
        return;
      }
      await this.openAsCollaborator(projectId, pass);
    } catch (error) {
      if (this.closing) {
        return;
      }
      this.error.set(error instanceof Error ? error.message : 'Could not open this game');
      this.status.set('error');
    }
  }

  /** `gone`: the project was deleted, so there is nothing left to save to or to leave. */
  async close({ gone = false } = {}): Promise<void> {
    if (this.closing) {
      return;
    }
    this.closing = true;
    if (this.preview()) {
      this.saves.stop();
      this.doc.destroy();
      this.status.set('closed');
      return;
    }
    if (this.joined) {
      this.blocked.leave();
    }
    this.election.stop();
    this.saves.stop();
    this.stopWaitingForSchema?.();
    if (this.confirmRetry) {
      clearTimeout(this.confirmRetry);
    }
    // y-webrtc allows one provider per room name per process, and the next shell on this project
    // opens that room while the save and leave below are still in flight.
    this.presence.disconnect();
    this.leaveRoom();
    try {
      if (!gone && this.election.isHost() && this.saves.dirty()) {
        await this.saves.save({ last: true });
      }
    } catch {
      /* best effort */
    }
    try {
      if (!gone && this.joined) {
        await this.leave();
      }
    } catch {
      /* session may already be gone */
    }
    this.doc.destroy();
    this.status.set('closed');
  }
}
