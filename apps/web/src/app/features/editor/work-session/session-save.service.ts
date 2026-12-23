import { Dialog } from '@angular/cdk/dialog';
import {
  computed,
  inject,
  Injectable,
  type Signal,
  signal,
  type WritableSignal,
} from '@angular/core';
import {
  type OpenedProjectResponseDto,
  projectContentControllerSaveCheckpoint,
  projectContentControllerSaveProjectContent,
  projectControllerFindOne,
  projectControllerUpdate,
  type ProjectExResponseDto,
} from '@naucto/api-client';
import { KEYS } from '@naucto/engine';
import { QueryClient } from '@tanstack/angular-query-experimental';
import type * as Y from 'yjs';

import { ANSWER_MS, answeredWithin } from '../../../core/api/answered-within';
import { ApiError, unwrap } from '../../../core/api/api-errors';
import { AuthStore } from '../../../core/auth/auth.store';
import { invalidateProjectHistory } from '../../../shared/queries/projects.queries';
import { qk } from '../../../shared/queries/query-keys';
import { parseTags } from '../../../shared/yjs/project-tags';
import { HostElectionService } from './host-election.service';

const AUTOSAVE_MS = 5 * 60 * 1000;
/**
 * How long the document must sit still before it is written out: long enough that a line being
 * typed is one save, short enough that stepping away leaves nothing unsaved. The server groups
 * saves that follow each other closely, so a pause costs no extra history.
 */
const QUIET_SAVE_MS = 3000;
/**
 * How long a save may go unanswered. The next ones wait for it, so a line that died in silence would
 * hold them all; past the 60 seconds at which the proxy answers for the server.
 */
const SAVE_ANSWER_MS = 90_000;
/** How long a deletion waits for the save being sent, somebody being held in its dialog meanwhile. */
const SAVE_WAIT_MS = 10_000;
/**
 * How long after a save or a read this client may still write without reading again. A computer that
 * slept hears of nothing, and may write before it notices it was cut off; whoever goes on working
 * saves more often than this.
 */
const LEVEL_MS = 60_000;

/** What `Y.applyUpdate` and the session's own seeding of the project's fields are written under. */
export const LOAD_ORIGIN = 'remote-init';

/** The project as the session holds it: whom the viewer blocked is told to a collaborator alone. */
export type SessionProject = ProjectExResponseDto &
  Partial<Pick<OpenedProjectResponseDto, 'blockedMembers'>>;

/** What a save reads of the session it writes out. */
export interface SavedSession {
  readonly doc: Y.Doc;
  readonly id: string;
  /** The project as the server last described it; a save that changes its metadata updates it. */
  readonly project: WritableSignal<SessionProject | null>;
  /** Open for writing: false while the session loads, and again once it has failed or closed. */
  readonly ready: Signal<boolean>;
  /** Set for a game loaded once to be looked at: nothing of it is ever written to the server. */
  readonly preview: Signal<string | null>;
  /**
   * Somebody else signed in over the editor since the session opened: whatever it still held to
   * send would reach the server in their name.
   */
  readonly foreign: Signal<boolean>;
  /**
   * Out of the session since this account was signed out, and until it is back with what the others
   * did meanwhile: its document may be behind the one the server holds.
   */
  readonly away: Signal<boolean>;
  /** Settles once whatever is being asked about this client's place is over, back in or not. */
  settled(): Promise<void>;
  /** Merges the game the server holds into the document. */
  mergeStored(limit: AbortSignal): Promise<void>;
  /** The document as the server stores it. */
  snapshot(): Blob;
}

/**
 * Writes the session out: the host on a quiet pause and on a timer, any collaborator on a click,
 * and tracks whether the server holds the latest edit.
 */
@Injectable()
export class SessionSaveService {
  private readonly queries = inject(QueryClient);
  private readonly election = inject(HostElectionService);
  private readonly auth = inject(AuthStore);
  private readonly dialog = inject(Dialog);
  private attached: SavedSession | null = null;
  private autosave: ReturnType<typeof setInterval> | null = null;
  private quiet: ReturnType<typeof setTimeout> | null = null;
  /** Bumped by every local or remote change, so a save knows whether it covered the latest one. */
  private edits = 0;
  /** The changes made here, not by a peer. */
  private ownEdits = 0;
  /** Where `ownEdits` stood when the person was last told that their session is over. */
  private toldAt = 0;
  private stopped = false;
  /**
   * The save on its way to the server. Each carries the whole game: sent side by side they share
   * the line until none gets through, and an older one can land last, over a newer one.
   */
  private sending: Promise<boolean> | null = null;
  private cut: AbortController | null = null;
  /** When the document last held all that the server did, after a read or a save. */
  private levelAt = 0;
  /** Bumped by whatever may have let the server get ahead, a read under way included. */
  private behind = 0;
  private reading: Promise<void> | null = null;
  private readCut: AbortController | null = null;
  /** Where `ownEdits` stood when the server or a peer last had them all. */
  private heldElsewhere = 0;
  /** No save starts: see `withoutSaving`. */
  private held = false;

  readonly dirty = signal(false);
  readonly lastSavedAt = signal<Date | null>(null);
  readonly saving = signal(false);
  /**
   * Set when the last write to the server did not land, and cleared by the next one that does.
   *
   * Autosave runs from a timer with nothing awaiting it, so a refusal has nowhere else to surface:
   * the work stays in the document and the reader would otherwise never be told.
   */
  readonly saveFailed = signal(false);
  /**
   * Connected, with no save in flight and none refused. `dirty` is left out on purpose: an edit
   * reaches the peers as it is typed, and its way to the server is a separate cycle on a timer.
   */
  readonly synced = computed(() => this.session.ready() && !this.saving() && !this.saveFailed());

  private get session(): SavedSession {
    if (!this.attached) {
      throw new Error('No session is attached to save');
    }
    return this.attached;
  }

  private meta(): {
    name: string;
    shortDesc: string;
    longDesc: string;
    tags: string[];
  } {
    const doc = this.session.doc;
    return {
      name: doc.getText(KEYS.projectName).toString(),
      shortDesc: doc.getText(KEYS.shortDescription).toString(),
      longDesc: doc.getText(KEYS.longDescription).toString(),
      tags: parseTags(doc.getText(KEYS.projectTags).toString()),
    };
  }

  /**
   * Invalidates every query that shows this project's metadata or serves its released content: each
   * screen caches them under a key of its own, and the editor's signal is only one of the copies.
   */
  private async invalidateProjectEverywhere(): Promise<void> {
    const id = this.session.id;
    await Promise.all([
      this.queries.invalidateQueries({ queryKey: qk.release(id) }),
      this.queries.invalidateQueries({ queryKey: qk.releaseContentUrl(id) }),
      this.queries.invalidateQueries({ queryKey: qk.releasesAll() }),
      this.queries.invalidateQueries({ queryKey: qk.projectsAll() }),
      this.queries.invalidateQueries({ queryKey: qk.profileAll() }),
    ]);
  }

  /**
   * Write the document out once the edits stop.
   *
   * Pushed back by every change, so it fires on the pause rather than during the typing. Guarded
   * by `save` itself, which is a no-op for a guest and before the session is ready.
   */
  private saveWhenQuiet(): void {
    if (this.quiet) {
      clearTimeout(this.quiet);
    }
    this.quiet = setTimeout(() => {
      this.quiet = null;
      // Swallowed for the same reason the interval swallows it: `save` has recorded the failure,
      // and a timer has nobody to rethrow to. The save being sent comes back here by itself for
      // what it missed.
      if (this.dirty() && this.sending === null) {
        void this.save().catch(() => undefined);
      }
    }, QUIET_SAVE_MS);
  }

  /**
   * Whoever put the question off goes on in an editor that looks as usual and saves nothing: a
   * refused save asks again, once for what they changed since, and so does the pause at which a
   * guest's edits are left to the host. Never over another dialog, which leaves it to the next one,
   * nor for the last save of an editor being left.
   */
  private repeatSignedOut(): void {
    if (this.auth.isAuthenticated()) {
      return;
    }
    if (this.auth.sessionExpired()) {
      this.toldAt = this.ownEdits;
    } else if (
      this.ownEdits !== this.toldAt &&
      !this.stopped &&
      this.dialog.openDialogs.length === 0
    ) {
      this.toldAt = this.ownEdits;
      this.auth.repeatSessionExpired();
    }
  }

  private level(): boolean {
    return Date.now() - this.levelAt < LEVEL_MS;
  }

  /** The server may hold more than the document: the next save reads it first. */
  fallBehind(): void {
    this.behind++;
    this.levelAt = 0;
  }

  /**
   * Has the document hold all that the server does. A save replaces the whole stored game: written
   * from a copy that missed something, it would take that away for good. When the read fails, so
   * does the save, which is tried again as any other.
   */
  async catchUp(): Promise<void> {
    while (!this.level()) {
      this.reading ??= this.read().finally(() => {
        this.reading = null;
      });
      await this.reading;
    }
  }

  private async read(): Promise<void> {
    const { behind } = this;
    const cut = new AbortController();
    this.readCut = cut;
    const limit = AbortSignal.timeout(ANSWER_MS);
    limit.addEventListener('abort', () => {
      cut.abort(limit.reason);
    });
    await this.session.mergeStored(cut.signal);
    if (behind === this.behind) {
      this.levelAt = Date.now();
    }
  }

  /** Reads at the first edit of a run, so that a page closed right after has what it needs to save. */
  private readAhead(): void {
    if (
      this.quiet === null &&
      this.election.isHost() &&
      this.session.ready() &&
      !this.session.away() &&
      !this.level()
    ) {
      void this.catchUp().catch(() => undefined);
    }
  }

  /** Sends the document and any changed project metadata; true when the metadata had changed. */
  private async write(session: SavedSession, keepalive: boolean): Promise<boolean> {
    let edits = this.edits;
    const cut = new AbortController();
    const limit = AbortSignal.timeout(SAVE_ANSWER_MS);
    limit.addEventListener('abort', () => {
      cut.abort(limit.reason);
    });
    this.cut = cut;
    const until = keepalive ? { keepalive: true } : { signal: cut.signal };
    this.saving.set(true);
    try {
      if (!keepalive) {
        await this.catchUp();
      }
      // Merged with, the document holds what was written while it was read.
      edits = this.edits;
      const own = this.ownEdits;
      // Of the same instant as the document: ahead of it, the name would be written into it once more
      // by whoever opens the two.
      const meta = this.meta();
      const { behind } = this;
      // The generated client resolves a refused request as a value, not a throw; a save the server
      // turned down must not go on to clear the dirty flag below.
      unwrap(
        await projectContentControllerSaveProjectContent({
          path: { id: session.id },
          body: { file: session.snapshot() },
          ...until,
        }),
      );
      this.heldElsewhere = own;
      if (behind === this.behind) {
        this.levelAt = Date.now();
      }
      const details = session.project();
      // The API refuses an empty name, and the document's copy is empty while it is being retyped.
      const name = meta.name.trim() ? meta.name : (details?.name ?? '');
      const changed =
        !session.foreign() &&
        !!details &&
        (details.name !== name ||
          (details.shortDesc ?? '') !== meta.shortDesc ||
          (details.longDesc ?? '') !== meta.longDesc ||
          JSON.stringify([...details.tags].sort()) !== JSON.stringify([...meta.tags].sort()));
      if (changed) {
        const updated = unwrap(
          await projectControllerUpdate({
            path: { id: session.id },
            body: {
              name,
              shortDesc: meta.shortDesc,
              longDesc: meta.longDesc,
              tags: meta.tags,
            },
            ...until,
          }),
        );
        session.project.set({ ...details, ...(updated as Partial<ProjectExResponseDto>) });
      }
      if (this.edits === edits) {
        this.dirty.set(false);
      }
      this.saveFailed.set(false);
      this.lastSavedAt.set(new Date());
      return changed;
    } catch (error) {
      this.saveFailed.set(true);
      if (error instanceof ApiError && error.status === 401) {
        this.repeatSignedOut();
      }
      throw error;
    } finally {
      this.saving.set(false);
      if (this.edits !== edits) {
        this.saveWhenQuiet();
      }
    }
  }

  /**
   * Persist the document and any changed project metadata, once the save being sent is through.
   *
   * One writer on the timer; anyone on a click. `force` is that click: a publish or a named
   * version has to carry the state it names, whoever pressed the button. `keepalive` is a page
   * going away, which has no time to wait for its turn.
   */
  async save(opts: { keepalive?: boolean; force?: boolean } = {}): Promise<void> {
    // A page going away saves all the same: its work would go with it if the project stays.
    if (this.held && !opts.keepalive) {
      return;
    }
    if (this.sending !== null && !opts.keepalive) {
      while (this.sending !== null) {
        await this.sending.catch(() => undefined);
      }
      // What was being sent already carried the latest edit, and landed.
      if (!this.dirty() && !this.saveFailed()) {
        return;
      }
    }
    const session = this.attached;
    // Before anything else, and whatever `force` says: a game looked at has no save at all.
    if (!session || session.preview() || session.foreign()) {
      return;
    }
    if (!session.ready()) {
      return;
    }
    // Signed out, it is sent all the same: refused, it says that nothing is saved, and to whom.
    if (session.away() && this.auth.isAuthenticated()) {
      if (!opts.force) {
        return;
      }
      await session.settled();
      if (session.away()) {
        throw new Error('Not back in the session');
      }
    }
    // A page going away has no time to read, and what it would write over may be somebody's work.
    if (opts.keepalive && !this.level()) {
      return;
    }
    if (!this.election.isHost() && !opts.force) {
      this.repeatSignedOut();
      return;
    }
    const sending = this.write(session, opts.keepalive ?? false).finally(() => {
      if (this.sending === sending) {
        this.sending = null;
      }
    });
    this.sending = sending;
    if (await sending) {
      await this.invalidateProjectEverywhere();
    }
    // Every save is a new autosave on the server, and the panel listing them would otherwise hold
    // the list as it stood when the editor opened. Making room for it under the one cap may have
    // let a named version go too.
    await Promise.all([
      invalidateProjectHistory(this.queries, session.id, 'versions'),
      invalidateProjectHistory(this.queries, session.id, 'checkpoints'),
    ]);
  }

  /** Gives up on the save being sent, for whoever is about to send what stands in its place. */
  async dropSending(): Promise<void> {
    this.cut?.abort();
    this.readCut?.abort();
    await this.sending?.catch(() => undefined);
  }

  /** The peers have every edit made here so far. */
  handOver(): void {
    this.heldElsewhere = this.ownEdits;
  }

  /** Whether some edits made here are nowhere else. */
  holdsAlone(): boolean {
    return this.ownEdits !== this.heldElsewhere;
  }

  private readonly onDocUpdate = (
    _update: Uint8Array,
    origin: unknown,
    _doc: Y.Doc,
    transaction: Y.Transaction,
  ): void => {
    // In a game looked at a change is nobody's unsaved work: there is nothing to save it to.
    if (origin === LOAD_ORIGIN || this.attached?.preview()) {
      return;
    }
    this.edits++;
    if (transaction.local) {
      this.ownEdits++;
      this.readAhead();
    }
    this.dirty.set(true);
    this.saveWhenQuiet();
  };

  /** Counts the session's edits from now on; `stop` lets go of its document. */
  attach(session: SavedSession): void {
    this.attached = session;
    session.doc.on('update', this.onDocUpdate);
  }

  startAutosave(): void {
    if (this.autosave) {
      return;
    }
    this.autosave = setInterval(() => {
      // Swallowed here because `save` has already recorded it; rethrowing would only reach a
      // timer, which has nobody to tell.
      if (this.dirty() && this.sending === null) {
        void this.save().catch(() => undefined);
      }
    }, AUTOSAVE_MS);
  }

  /**
   * Runs what may take the project away, with no save across it. The server looks for the project
   * before it stores what it is sent, so a save on its way meanwhile could leave the document of a
   * deleted game in the store. The one being sent is waited for, though not for ever: past that,
   * this fails without running anything. The ones that fell due are made up for when it fails.
   * Once `run` went through there is nothing to save to any more.
   */
  async withoutSaving(run: () => Promise<void>): Promise<void> {
    this.held = true;
    try {
      await answeredWithin(SAVE_WAIT_MS, async () => {
        while (this.sending !== null) {
          await this.sending.catch(() => undefined);
        }
      });
      await run();
    } catch (error) {
      this.held = false;
      if (this.dirty()) {
        this.saveWhenQuiet();
      }
      throw error;
    }
  }

  /** Stops every timed save and the edit count; an explicit `save` still goes through. */
  stop(): void {
    this.stopped = true;
    if (this.autosave) {
      clearInterval(this.autosave);
    }
    this.autosave = null;
    if (this.quiet) {
      clearTimeout(this.quiet);
    }
    this.quiet = null;
    this.session.doc.off('update', this.onDocUpdate);
  }

  async saveCheckpoint(name: string): Promise<void> {
    const session = this.session;
    if (session.preview()) {
      return;
    }
    unwrap(
      await projectContentControllerSaveCheckpoint({
        path: { id: session.id, name },
        body: { file: session.snapshot() },
      }),
    );
    // Under the one cap, the new version may have let an autosave or an older named one go.
    await Promise.all([
      invalidateProjectHistory(this.queries, session.id, 'checkpoints'),
      invalidateProjectHistory(this.queries, session.id, 'versions'),
    ]);
  }

  async refreshProject(): Promise<void> {
    const session = this.session;
    session.project.set(unwrap(await projectControllerFindOne({ path: { id: session.id } })));
    await this.invalidateProjectEverywhere();
  }
}
