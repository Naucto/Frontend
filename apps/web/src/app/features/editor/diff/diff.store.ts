import { computed, DestroyRef, effect, inject, Injectable, signal } from '@angular/core';
import { Router } from '@angular/router';
import {
  aiProjectControllerReview,
  aiProjectControllerWorkspaceOf,
  aiProjectControllerWorkspacePart,
  type AiWorkspaceReviewDto,
} from '@naucto/api-client';
import {
  bytesToBase64,
  type ChangeItem,
  computeChanges,
  decide,
  type Decision,
  decisionOf,
  DIFF_EDITORS,
  type DiffEditor,
  type DiffKind,
  displayState,
  EditableGame,
  type FileDiff,
  fileDiffs,
  type GridEntryChange,
  keepLive,
  mergeAccepted,
  mergeWithDoubts,
  openState,
  type SoundChange,
  type SoundPart,
  type SpriteDoubt,
  unitOf,
} from '@naucto/engine';
import * as Y from 'yjs';

import { ApiError, unwrap } from '../../../core/api/api-errors';
import { EditorModeService } from '../../../shared/editing/editor-mode.service';
import {
  injectProjectCheckpoints,
  injectProjectVersions,
} from '../../../shared/queries/projects.queries';
import { loadVersionDoc } from '../game/version-snapshot';
import { historyOf, type HistoryRow } from '../game/versions-popover.component';
import { WorkSessionService } from '../work-session/work-session.service';
import { type AiProposal, type AiSave, isConflict, proposeOnto, signatureOf } from './ai-proposal';

/**
 * One side of a comparison: `current`, the document open in the editor, or a saved version by its
 * key.
 */
export type SnapshotRef = string;

/**
 * `review` takes changes into the open document one at a time; `compare` only shows how two
 * versions differ and decides nothing.
 */
export type DiffMode = 'review' | 'compare';

/** The assistant's pending changes, written through the MCP: a side as a version is one. */
export const AI_REF = 'ai';

/** What a review makes of the open document. */
interface Merged {
  kept: ChangeItem[];
  /** With the kept changes in it. */
  state: Uint8Array;
  /** With the ones still waiting as well. */
  draft: Uint8Array;
}

/** How a review ended: nothing is written into the project unless it is `applied`. */
export type ApplyOutcome = 'applied' | 'closed' | 'stale';

type AiCategory = NonNullable<AiWorkspaceReviewDto['categories']>[number];

const CATEGORY: Record<Exclude<DiffEditor, 'sound'>, AiCategory> = {
  // The actions are what the code reads the player by; there is no category of their own.
  game: 'CODE',
  code: 'CODE',
  art: 'SPRITES',
  map: 'MAPS',
  net: 'MULTIPLAYER',
};

/** What the kept changes touched, for the game's AI badge. */
function categoriesOf(kept: readonly ChangeItem[]): AiCategory[] {
  const out = new Set<AiCategory>();
  for (const item of kept) {
    if ('part' in item) {
      out.add(item.part === 'sfx' ? 'SFX' : 'MUSIC');
    } else if (item.editor !== 'sound') {
      out.add(CATEGORY[item.editor]);
    }
  }
  return [...out];
}

/** What the editors draw in diff mode: the changes as they land, or one side by itself. */
export type DiffLens = 'diff' | 'before' | 'after';

/** What the play buttons play in diff mode; `picks` is what was not refused. */
export type DiffListen = 'current' | 'incoming' | 'picks';

/** How long the live document is left to settle before the changes are worked out again. */
const RECOMPUTE_MS = 300;

/**
 * Diff mode of one editing session: which two snapshots are set against each other, every change
 * between them, and what the person decided about each.
 *
 * Every change comes from a plain diff of the two snapshots, grouped here in the client. Nothing
 * is written while the mode is on (the editor mode is `diff`, which closes writing); `apply` is the
 * one step that writes, the kept changes merged into the open document at once.
 *
 * What the assistant made is the exception to the plain diff: it is first carried onto the open
 * document, so that only what the assistant changed is offered.
 */
@Injectable()
export class DiffStore {
  private readonly session = inject(WorkSessionService);
  private readonly editorMode = inject(EditorModeService);
  private readonly router = inject(Router);

  readonly on = signal(false);
  readonly from = signal<SnapshotRef>('current');
  readonly to = signal<SnapshotRef>('current');

  private readonly versions = injectProjectVersions(() => this.session.id);
  private readonly checkpoints = injectProjectCheckpoints(() => this.session.id);
  /** Every saved version, newest first, as the versions popover lists them. */
  readonly history = computed<HistoryRow[]>(() =>
    historyOf(this.checkpoints.data() ?? [], this.versions.data() ?? []),
  );

  /** Saved versions loaded so far, by key. A version never changes once saved. */
  private readonly loaded = signal<ReadonlyMap<string, EditableGame>>(new Map());
  /** The documents under `loaded`, which a display is merged from. */
  private readonly docs = new Map<string, Y.Doc>();
  /**
   * What the editors draw while the mode is on: the changes not refused, as they would land.
   * A document of its own, written only here and never saved, so a canvas follows it as it
   * follows the project.
   */
  readonly viewGame = new EditableGame(new Y.Doc());
  private readonly viewReady = signal(false);
  /** The game an editor draws: the display in diff mode, the project otherwise. */
  readonly shown = computed(() =>
    this.on() && this.viewReady() ? this.viewGame : this.session.game,
  );
  readonly loading = signal(false);
  readonly loadFailed = signal(false);
  /** The assistant has written nothing to review yet. */
  readonly aiEmpty = signal(false);
  /** The revision of the assistant's save that was read, which a review names. */
  private aiRevision = 0;
  private readonly aiSave = signal<AiSave | null>(null);
  /** A review is being sent: nothing of it may change until it was. */
  readonly applying = signal(false);
  private destroyed = false;
  /** Moves when the open document changes, which no signal reports by itself. */
  private readonly tick = signal(0);

  readonly mode = computed<DiffMode>(() =>
    this.from() === 'current' && this.to() !== 'current' ? 'review' : 'compare',
  );

  private readonly snapshot = (ref: SnapshotRef): EditableGame | null => {
    this.tick();
    return ref === 'current' ? this.session.game : (this.loaded().get(ref) ?? null);
  };
  /**
   * The open document is the same object after an edit, so each side reports a change at every
   * tick: the changes are worked out again while a collaborator edits, and a decision stays on its
   * change by key.
   */
  private readonly moved = { equal: (): boolean => false };
  readonly before = computed(() => (this.on() ? this.snapshot(this.from()) : null), this.moved);
  /** What the assistant offers the open document, while that is what is reviewed. */
  private readonly proposal = computed<AiProposal | null>(() => {
    const save = this.aiSave();
    this.tick();
    return this.on() && save && this.from() === 'current' && this.to() === AI_REF
      ? proposeOnto(save, this.session.doc)
      : null;
  });
  readonly after = computed(
    () => (this.on() ? (this.proposal()?.game ?? this.snapshot(this.to())) : null),
    this.moved,
  );

  /** Every change, in rail order. Empty while either side is still loading. */
  readonly items = computed<ChangeItem[]>(() => {
    const before = this.before();
    const after = this.after();
    if (!before || !after || before === after) {
      return [];
    }
    const items = computeChanges(before, after);
    const order = (item: ChangeItem): number => DIFF_EDITORS.indexOf(item.editor);
    return items.sort((a, b) => order(a) - order(b));
  });

  /** The rows and hunks of each changed file, which the CODE tab draws. */
  readonly files = computed<Map<string, FileDiff>>(() => {
    const before = this.before();
    const after = this.after();
    return before && after && before !== after
      ? fileDiffs(before, after)
      : new Map<string, FileDiff>();
  });

  private readonly taken = signal<ReadonlyMap<string, Decision>>(new Map());
  /** What was decided, about the changes there still are. */
  readonly decisions = computed(() => {
    const live = keepLive(this.items(), this.taken());
    for (const item of this.items()) {
      // Kept before someone changed the same part: to be decided again, with that in sight.
      if (
        live.get(item.key) === 'ok' &&
        this.conflicts().has(item.key) &&
        !this.faced.has(item.key)
      ) {
        live.delete(item.key);
      }
    }
    return live;
  });
  /** The conflicts that were kept knowing they were. */
  private readonly faced = new Set<string>();
  /** The changes that would replace what someone did since the assistant started. */
  readonly conflicts = computed<ReadonlySet<string>>(() => {
    const proposal = this.proposal();
    return new Set(
      this.items()
        .filter((item) => isConflict(proposal, item))
        .map((item) => item.key),
    );
  });

  readonly currentKey = signal<string | null>(null);

  /** The changes as they are counted and stepped through, each by its first one. */
  private readonly units = computed(() => {
    const units = new Map<string, ChangeItem[]>();
    for (const item of this.items()) {
      const unit = unitOf(item);
      units.set(unit, [...(units.get(unit) ?? []), item]);
    }
    return units;
  });
  readonly total = computed(() => this.units().size);
  readonly reviewed = computed(
    () =>
      [...this.units().values()].filter((unit) =>
        unit.every((item) => this.decisions().has(item.key)),
      ).length,
  );
  readonly pending = computed(() => this.items().filter((item) => !this.decisions().has(item.key)));

  /** What each rail tab shows: changes still to decide, or every change when only comparing. */
  readonly counts = computed<Record<DiffEditor, number>>(() => {
    const counts: Record<DiffEditor, number> = {
      game: 0,
      code: 0,
      art: 0,
      map: 0,
      sound: 0,
      net: 0,
    };
    const shown = this.mode() === 'review' ? this.pending() : this.items();
    for (const [, item] of new Map(shown.map((each) => [unitOf(each), each]))) {
      counts[item.editor] += 1;
    }
    return counts;
  });

  /** One side alone, or the changes; an editor that offers the choice puts it back on leaving. */
  readonly lens = signal<DiffLens>('diff');
  /** The changed colours shown as they were, so the rest can be judged without them. */
  readonly colourBefore = signal<ReadonlySet<number>>(new Set());
  readonly listen = signal<DiffListen>('picks');
  /** Whether a mark over the editor says the changes: nothing is marked on one side alone. */
  readonly marks = computed(() => this.on() && this.lens() === 'diff');

  constructor() {
    effect(() => {
      this.editorMode.choose(this.on() ? 'diff' : 'normal');
    });
    effect(() => {
      if (this.on()) {
        void this.load(this.from());
        void this.load(this.to());
      }
    });
    effect(() => {
      const after = this.after();
      const items = this.items();
      const decisions = this.decisions();
      const from = this.from() === 'current' ? this.session.doc : this.docs.get(this.from());
      if (!this.on() || !after || !from) {
        this.viewReady.set(false);
        return;
      }
      const lens = this.lens();
      const before = this.colourBefore();
      const shown = items.filter(
        (item) =>
          item.type !== 'palette' || decisions.get(item.key) === 'ok' || !before.has(item.index),
      );
      this.viewGame.restoreFrom(
        lens === 'diff'
          ? displayState(from, after, shown, decisions)
          : mergeAccepted(
              from,
              after,
              items,
              new Set(lens === 'after' ? items.map((item) => item.key) : []),
            ),
      );
      this.viewReady.set(true);
    });
    effect((onCleanup) => {
      const proposal = this.proposal();
      onCleanup(() => proposal?.close());
    });
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onUpdate = (): void => {
      if (!this.on() || timer) {
        return;
      }
      timer = setTimeout(() => {
        timer = null;
        this.tick.update((count) => count + 1);
      }, RECOMPUTE_MS);
    };
    this.session.doc.on('update', onUpdate);
    inject(DestroyRef).onDestroy(() => {
      this.destroyed = true;
      this.session.doc.off('update', onUpdate);
      if (timer) {
        clearTimeout(timer);
      }
      for (const game of this.loaded().values()) {
        game.destroy();
      }
      this.viewGame.destroy();
    });
  }

  /**
   * Turns diff mode on, on what the assistant made unless two sides were already chosen.
   * Turning it off drops every decision not applied.
   */
  setOn(on: boolean): void {
    if (this.applying()) {
      return;
    }
    if (on) {
      // The assistant may have written since it was last looked at.
      this.dropAi();
    }
    if (on && this.from() === this.to()) {
      this.from.set('current');
      this.to.set(AI_REF);
    }
    if (!on) {
      this.forget();
    }
    this.on.set(on);
  }

  choose(side: 'from' | 'to', ref: SnapshotRef): void {
    if (this.applying()) {
      return;
    }
    this[side].set(ref);
    this.forget();
  }

  private forget(): void {
    this.taken.set(new Map());
    this.faced.clear();
    this.lens.set('diff');
    this.colourBefore.set(new Set());
    this.currentKey.set(null);
  }

  private dropAi(): void {
    this.aiSave.set(null);
    this.docs.delete(AI_REF);
    if (!this.loaded().has(AI_REF)) {
      return;
    }
    this.loaded.update((held) => {
      const next = new Map(held);
      next.get(AI_REF)?.destroy();
      next.delete(AI_REF);
      return next;
    });
  }

  private async load(ref: SnapshotRef): Promise<void> {
    if (ref === 'current' || this.loaded().has(ref)) {
      return;
    }
    const row = this.history().find((held) => held.key === ref);
    if (ref !== AI_REF && !row) {
      return;
    }
    this.loading.set(true);
    this.loadFailed.set(false);
    try {
      if (!row) {
        await this.loadAi();
        return;
      }
      const doc = await loadVersionDoc(this.session.id, row);
      // Looked at only: nothing in a saved version is ever written from here.
      const game = new EditableGame(doc, () => false);
      this.docs.set(ref, doc);
      this.loaded.update((held) => new Map(held).set(ref, game));
    } catch {
      this.loadFailed.set(true);
    } finally {
      this.loading.set(false);
    }
  }

  /** Reads what the assistant wrote, in the place of what was read before. */
  private async loadAi(): Promise<void> {
    const workspace = unwrap(
      await aiProjectControllerWorkspaceOf({ path: { id: this.session.id } }),
    );
    if (this.destroyed) {
      return;
    }
    this.aiRevision = workspace.revision;
    const written = workspace.revision > 0;
    this.aiEmpty.set(!written);
    this.dropAi();
    if (!written) {
      return;
    }
    // Two game documents as they are kept: blobs the server never read.
    const [draft, base] = await Promise.all(
      (['draft', 'base'] as const).map(async (part) =>
        bytesToBase64(
          new Uint8Array(
            await (
              unwrap(
                await aiProjectControllerWorkspacePart({
                  path: { id: this.session.id, part },
                  parseAs: 'blob',
                }),
              ) as Blob
            ).arrayBuffer(),
          ),
        ),
      ),
    );
    if (this.destroyed || draft === undefined || base === undefined) {
      return;
    }
    // Looked at only: nothing in the assistant's draft is ever written from here.
    const { game } = openState(draft, () => false);
    this.docs.set(AI_REF, game.doc);
    this.loaded.update((held) => new Map(held).set(AI_REF, game));
    this.aiSave.set({ draft, base });
  }

  /** Reads it again, keeping what was decided about the changes that are still the same. */
  private async reloadAi(): Promise<void> {
    const taken = this.taken();
    const said = this.signatures();
    await this.loadAi();
    const says = this.signatures();
    this.taken.set(new Map([...taken].filter(([key]) => said.get(key) === says.get(key))));
  }

  private signatures(): Map<string, string> {
    const after = this.after();
    const files = this.files();
    return new Map(
      after ? this.items().map((item) => [item.key, signatureOf(item, files, after)]) : [],
    );
  }

  decisionOf(key: string): Decision {
    return decisionOf(this.decisions(), key);
  }

  /** Decides `keys` and whatever they pull with them. Only a review decides anything. */
  decide(keys: readonly string[], decision: Decision): void {
    if (this.mode() !== 'review' || this.applying()) {
      return;
    }
    const taken = decide(this.items(), this.decisions(), keys, decision);
    for (const [key, held] of taken) {
      if (held === 'ok' && this.conflicts().has(key)) {
        this.faced.add(key);
      }
    }
    this.taken.set(taken);
  }

  /**
   * Decides everything left. Keeping it all leaves the conflicts, and what cannot go without one,
   * to be kept one at a time: each replaces what someone else did.
   */
  decideAll(decision: Exclude<Decision, 'pending'>): void {
    const keys = this.pending().map((item) => item.key);
    const conflicts = this.conflicts();
    this.decide(
      decision === 'no' || !conflicts.size
        ? keys
        : keys.filter((key) =>
            [...decide(this.items(), new Map(), [key], 'ok').keys()].every(
              (pulled) => !conflicts.has(pulled) || this.decisions().get(pulled) === 'ok',
            ),
          ),
      decision,
    );
  }

  /** Whether a change is still marked: not decided yet, or only compared. */
  isOpen(item: ChangeItem): boolean {
    return this.mode() === 'compare' || !this.decisions().has(item.key);
  }

  /** Where a person stands on several changes decided together. */
  groupDecision(items: readonly ChangeItem[]): Decision {
    const decisions = new Set(items.map((item) => this.decisionOf(item.key)));
    return decisions.size === 1 ? ([...decisions][0] ?? 'pending') : 'pending';
  }

  /** How many changes still marked there are among `items`, as they are counted. */
  countOf(items: readonly ChangeItem[]): number {
    return new Set(items.filter((item) => this.isOpen(item)).map(unitOf)).size;
  }

  private readonly byContainer = computed(() => {
    const out = new Map<string, ChangeItem[]>();
    for (const item of this.items()) {
      out.set(item.container, [...(out.get(item.container) ?? []), item]);
    }
    return out;
  });

  /** Every change of one sound entry, while diff mode is on. */
  soundItems(part: SoundPart, id: string): readonly ChangeItem[] {
    return this.on() ? (this.byContainer().get(`sound:${part}:${id}`) ?? []) : [];
  }

  /** A sound entry added or removed whole, decided beside its name. */
  soundWhole(part: SoundPart, id: string): SoundChange | undefined {
    return this.soundItems(part, id).find((item): item is SoundChange => item.type === 'sound');
  }

  /** How a sound entry differs, as its list row and picker mark it. */
  soundKind(part: SoundPart, id: string): DiffKind | undefined {
    const open = this.soundItems(part, id).filter((item) => this.isOpen(item));
    return open.find((item) => item.type === 'sound')?.kind ?? (open.length ? 'EDIT' : undefined);
  }

  /** Whether an entry is only listed for its decision to be taken back. */
  isGone(whole: ChangeItem | undefined): boolean {
    const decision = whole && this.decisions().get(whole.key);
    return whole?.kind === 'NEW'
      ? decision === 'no'
      : whole?.kind === 'DELETED' && decision === 'ok';
  }

  /** A sheet or a map added or removed whole. */
  gridWhole(container: string): GridEntryChange | undefined {
    return this.on()
      ? this.byContainer()
          .get(container)
          ?.find((item): item is GridEntryChange => item.type === 'sheet' || item.type === 'map')
      : undefined;
  }

  /** The game the play buttons play from while diff mode is on, put into `target`. */
  listenInto(target: EditableGame): void {
    const after = this.after();
    const from = this.from() === 'current' ? this.session.doc : this.docs.get(this.from());
    if (!after || !from) {
      return;
    }
    const listen = this.listen();
    const decisions = this.decisions();
    const taken = this.items().filter((item) => {
      const decision = decisions.get(item.key);
      return (
        listen === 'incoming' || (listen === 'current' ? decision === 'ok' : decision !== 'no')
      );
    });
    target.restoreFrom(
      mergeAccepted(from, after, this.items(), new Set(taken.map((item) => item.key))),
    );
  }

  /** The lines that would name the wrong sprite once the kept changes are written. */
  doubts(): SpriteDoubt[] {
    const after = this.after();
    if (this.mode() !== 'review' || !after) {
      return [];
    }
    const items = this.items();
    const decisions = this.decisions();
    const kept = items.filter((item) => decisions.get(item.key) === 'ok');
    return mergeWithDoubts(this.session.doc, after, items, new Set(kept.map((item) => item.key)))
      .doubts;
  }

  /** The change `currentKey` names, which the tab that holds it shows. */
  readonly current = computed(() => {
    const key = this.currentKey();
    return this.on() ? this.items().find((item) => item.key === key) : undefined;
  });

  itemsOf(editor: DiffEditor): ChangeItem[] {
    return this.items().filter((item) => item.editor === editor);
  }

  /** Selects a change and opens the tab it is reviewed in. */
  focus(item: ChangeItem): void {
    this.currentKey.set(item.key);
    void this.router.navigate(['/edit', this.session.id, item.editor]);
  }

  /** The next change (or the previous one), across every editor, wrapping round. */
  step(by: 1 | -1): void {
    const units = [...this.units().values()];
    const at = units.findIndex((unit) => unit.some((item) => item.key === this.currentKey()));
    const start = at < 0 && by < 0 ? 0 : at;
    const next = units[(start + by + units.length) % units.length]?.[0];
    if (next) {
      this.focus(next);
    }
  }

  /**
   * Writes what was accepted into the open document and leaves diff mode: the one write diff mode
   * makes, merged against the document as it stands now and put back through the game's gate like
   * a restore, so it reaches every peer and the autosave.
   *
   * A review of the assistant's is taken to the server first. Refused there, because the assistant
   * wrote meanwhile, nothing was written anywhere and what still stands of the choices is kept.
   */
  async apply(): Promise<ApplyOutcome> {
    if (this.mode() !== 'review' || !this.after() || this.applying()) {
      return 'closed';
    }
    this.applying.set(true);
    let outcome: ApplyOutcome;
    try {
      outcome = await (this.to() === AI_REF
        ? this.applyAi()
        : Promise.resolve(this.write() ? 'applied' : 'closed'));
    } finally {
      this.applying.set(false);
    }
    if (outcome === 'applied') {
      this.setOn(false);
    }
    return outcome;
  }

  private merged(): Merged | null {
    this.tick.update((count) => count + 1);
    const after = this.after();
    if (!after) {
      return null;
    }
    const items = this.items();
    const decisions = this.decisions();
    const kept = items.filter((item) => decisions.get(item.key) === 'ok');
    const merge = (taken: readonly ChangeItem[]): Uint8Array =>
      mergeAccepted(this.session.doc, after, items, new Set(taken.map((item) => item.key)));
    return {
      kept,
      state: merge(kept),
      draft: merge(items.filter((item) => decisions.get(item.key) !== 'no')),
    };
  }

  private write(): Merged | null {
    const merged = this.merged();
    this.editorMode.choose('normal');
    if (!merged || !this.editorMode.canWrite()) {
      this.editorMode.choose('diff');
      return null;
    }
    this.session.game.restoreFrom(merged.state);
    return merged;
  }

  private async applyAi(): Promise<ApplyOutcome> {
    const review = this.merged();
    if (!review) {
      return 'closed';
    }
    try {
      // The document is sent as it is, without the kept changes: were this page closed before they
      // are written, they would still be offered.
      this.aiRevision = await this.sendReview(
        Y.encodeStateAsUpdate(this.session.doc),
        review.draft,
        categoriesOf(review.kept),
      );
    } catch (error) {
      if (!(error instanceof ApiError) || error.status !== 409) {
        throw error;
      }
      await this.reloadAi();
      return 'stale';
    }
    const written = this.destroyed ? null : this.write();
    if (written?.kept.length) {
      // Now that the kept changes are in the document they are no longer the assistant's. Where
      // this is lost they are known to be in both, and are not offered again all the same.
      await this.sendReview(written.state, written.draft, []).catch(() => undefined);
    }
    return written ? 'applied' : 'closed';
  }

  private async sendReview(
    base: Uint8Array,
    draft: Uint8Array,
    categories: AiCategory[],
  ): Promise<number> {
    const answer = unwrap(
      await aiProjectControllerReview({
        path: { id: this.session.id },
        body: {
          revision: this.aiRevision,
          base: new Blob([new Uint8Array(base)]),
          draft: new Blob([new Uint8Array(draft)]),
          categories,
        },
      }),
    );
    return answer.revision;
  }
}
