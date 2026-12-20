import { computed, DestroyRef, effect, inject, Injectable, untracked } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import {
  defaultInstrument,
  EditableGame,
  type Note,
  type NoteSheet,
  type Pattern,
  type Song,
} from '@naucto/engine';
import { DialogService, type PresenceDot, ToastService } from '@naucto/ui';
import { firstValueFrom } from 'rxjs';
import * as Y from 'yjs';

import { EditorModeService } from '../../../shared/editing/editor-mode.service';
import { type Collaborator } from '../../../shared/editing/presence';
import { SoundPlayer } from '../../../shared/sound/sound-player';
import { ySignal } from '../../../shared/yjs/y-signal';
import { DiffStore } from '../diff/diff.store';
import { injectUndo } from '../state/undo-scope';
import { SessionPresenceService } from '../work-session/session-presence.service';
import { WorkSessionService } from '../work-session/work-session.service';
import {
  InstrumentDialog,
  type InstrumentDialogData,
  type InstrumentDialogResult,
} from './instrument.dialog';
import {
  NewInstrumentDialog,
  type NewInstrumentDialogData,
  type NewInstrumentResult,
} from './new-instrument.dialog';
import { SoundStore, type SoundWindow } from './sound.store';
import { blankPattern, pad2, patternLabel } from './sound-library';
import { SoundLibrary } from './sound-library';

const UNDO_TOAST_MS = 6000;
const UNDO_LIMIT = 200;
const WINDOW_OF_SURFACE: Partial<Record<string, SoundWindow>> = {
  'sound:timeline': 'timeline',
  'sound:patterns': 'patterns',
  'sound:sfx': 'sfx',
  'sound:inspector': 'instruments',
  'sound:instruments': 'instruments',
};

@Injectable()
export class SoundDeck {
  readonly session = inject(WorkSessionService);
  readonly presence = inject(SessionPresenceService);
  readonly store = inject(SoundStore);
  readonly mode = inject(EditorModeService);
  readonly dialogs = inject(DialogService);
  readonly transloco = inject(TranslocoService);
  private readonly toasts = inject(ToastService);
  private undoToast: { id: number; item: unknown } | null = null;
  private readonly diff = inject(DiffStore);
  readonly library = new SoundLibrary(this.session.game);
  readonly undo = injectUndo(
    [
      this.session.game.instruments,
      this.session.game.patterns,
      this.session.game.sfx,
      this.session.game.songs,
      this.session.game.samples,
    ],
    { limit: { steps: UNDO_LIMIT, transact: (change) => this.session.game.transact(change) } },
  );
  readonly palette = ySignal(
    () => this.session.game.palette,
    (cb) => this.session.game.onPaletteChange(cb),
  );
  readonly player = new SoundPlayer(this.session.game, {
    metronome: () => (this.store.metronome() ? this.store.metronomeSettings() : null),
  });
  /** What diff mode plays: the project with the changes one chose to hear. */
  private readonly heard = new EditableGame(new Y.Doc());

  readonly marked = computed<string[]>(() => {
    const source = this.player.playing();
    return source ? [source] : [];
  });
  readonly peers = computed(() => {
    const out = new Map<SoundWindow, Collaborator[]>();
    for (const collaborator of this.presence.collaborators()) {
      const window = collaborator.isSelf
        ? undefined
        : WINDOW_OF_SURFACE[collaborator.cursor?.tab ?? ''];
      if (window) {
        out.set(window, [...(out.get(window) ?? []), collaborator]);
      }
    }
    return out;
  });
  private readonly openBy = computed(() => {
    const out = new Map<string, PresenceDot[]>();
    for (const collaborator of this.presence.collaborators()) {
      const item = collaborator.view?.tab === 'sound' ? collaborator.view.item : undefined;
      if (!collaborator.isSelf && item) {
        const dot = {
          id: collaborator.clientId,
          name: collaborator.name,
          colour: collaborator.colour,
        };
        out.set(item, [...(out.get(item) ?? []), dot]);
      }
    }
    return out;
  });
  /** The others who have this item open, the key written the way the view publishes it. */
  private peersOn(item: string): PresenceDot[] {
    return this.openBy().get(item) ?? [];
  }

  readonly songPeers = (slot: string): PresenceDot[] => this.peersOn(`song:${slot}`);
  readonly sfxPeers = (slot: string): PresenceDot[] => this.peersOn(`sfx:${slot}`);
  readonly instrumentPeers = (id: string): PresenceDot[] => this.peersOn(`instrument:${id}`);
  readonly patternPeers = (slot: number): PresenceDot[] => this.peersOn(`pattern:${String(slot)}`);

  readonly instrumentList = computed(() => [...this.library.instruments().values()]);
  readonly instrument = computed(() => {
    const id = this.store.instrumentId();
    return (id ? this.library.instruments().get(id) : null) ?? this.instrumentList()[0] ?? null;
  });

  constructor() {
    // Choosing other changes to hear stops what plays, as switching diff mode on or off does.
    effect(() => {
      const game = this.diff.on() ? this.heard : this.session.game;
      this.diff.listen();
      untracked(() => {
        this.player.hear(game);
      });
    });
    const stale = (): void => {
      if (this.undoToast && this.undo.manager.undoStack.at(-1) !== this.undoToast.item) {
        this.toasts.dismiss(this.undoToast.id);
        this.undoToast = null;
      }
    };
    this.undo.manager.on('stack-item-added', stale);
    this.undo.manager.on('stack-item-popped', stale);
    inject(DestroyRef).onDestroy(() => {
      if (this.undoToast) {
        this.toasts.dismiss(this.undoToast.id);
      }
      this.player.destroy();
      this.heard.destroy();
      this.library.destroy();
      this.presence.setCursor(null);
    });
  }

  /** The sheet as diff mode was asked to play it, or the one on screen. */
  private heardSheet(source: 'patterns' | 'sfx', sheet: NoteSheet): NoteSheet {
    if (!this.diff.on()) {
      return sheet;
    }
    this.diff.listenInto(this.heard);
    const id = (sheet as { id?: string }).id ?? '';
    return source === 'patterns'
      ? (this.heard.getPatterns().get(id) ?? { ...sheet, notes: [] })
      : (this.heard.getSfx().get(String(this.store.sfxSlot())) ?? { ...sheet, notes: [] });
  }

  playSheet(source: 'patterns' | 'sfx', sheet: NoteSheet, loop: boolean): Promise<void> {
    return this.player.playSheet(source, this.heardSheet(source, sheet), loop);
  }

  async playSong(
    shown: Song,
    loop: boolean,
    end: number,
    silenced: readonly number[],
  ): Promise<void> {
    if (this.diff.on()) {
      this.diff.listenInto(this.heard);
    }
    const song = this.diff.on() ? this.heard.getSongs().get(String(this.store.songSlot())) : shown;
    if (song) {
      await this.player.playSong(song, loop, end, silenced);
    }
  }

  /** What plays in diff mode is the version chosen to be heard, which an edit on screen is not. */
  refreshSheet(source: 'patterns' | 'sfx', sheet: NoteSheet): void {
    if (!this.diff.on()) {
      this.player.refreshSheet(source, sheet);
    }
  }

  refreshSong(song: Song, silenced: readonly number[]): void {
    if (!this.diff.on()) {
      this.player.refreshSong(song, silenced);
    }
  }

  audition(event: { instrument: string; pitch: number }): void {
    const inst = this.library.instruments().get(event.instrument);
    if (inst) {
      this.player.preview(inst, event.pitch, 0.3);
    }
  }

  holdKey(event: { instrument: string; pitch: number }): void {
    const inst = this.library.instruments().get(event.instrument);
    if (inst) {
      this.player.holdKey(inst, event.pitch);
    }
  }

  notify(message: string): void {
    this.toasts.show(message);
  }

  removeWithUndo(remove: () => void, message: string): void {
    const manager = this.undo.manager;
    manager.stopCapturing();
    const before = manager.undoStack.length;
    remove();
    manager.stopCapturing();
    if (manager.undoStack.length === before) {
      return;
    }
    if (this.undoToast) {
      this.toasts.dismiss(this.undoToast.id);
    }
    const item = manager.undoStack.at(-1);
    const id = this.toasts.show(message, 'info', UNDO_TOAST_MS, {
      action: {
        label: this.transloco.translate('editor.undo'),
        run: () => {
          if (manager.undoStack.at(-1) === item) {
            manager.undo();
          }
        },
      },
    });
    this.undoToast = { id, item };
  }

  /**
   * The notes a sheet keeps when cut to `steps`, those past the end cut at it; null when some
   * would go and the person keeps the sheet as it is.
   */
  async notesWithin(sheet: NoteSheet, steps: number, title: string): Promise<Note[] | null> {
    const kept = sheet.notes
      .filter((note) => note.step < steps)
      .map((note) => ({ ...note, length: Math.min(note.length, steps - note.step) }));
    if (kept.length === sheet.notes.length) {
      return kept;
    }
    const confirmed = await this.dialogs.confirmDanger({
      title,
      message: this.transloco.translate('editor.sound.shortenMessage', {
        n: sheet.notes.length - kept.length,
      }),
      confirmLabel: this.transloco.translate('editor.sound.shorten'),
    });
    return confirmed ? kept : null;
  }

  /** Asks before emptying a sheet of its notes, then empties it with Undo in the toast. */
  async clearSheet(
    sheet: NoteSheet,
    text: { title: string; message: string; what: string },
    empty: () => void,
  ): Promise<void> {
    const count = sheet.notes.length;
    if (!count) {
      return;
    }
    const confirmed = await this.dialogs.confirmDanger({
      title: text.title,
      message: text.message,
      confirmLabel: this.transloco.translate('editor.sound.clear'),
    });
    if (confirmed) {
      this.removeWithUndo(
        empty,
        this.transloco.translate('editor.sound.toast.notesCleared', { n: count, what: text.what }),
      );
    }
  }

  createPattern(): Pattern {
    const slot = this.library.nextPatternSlot();
    const song = this.library.songs().get(String(this.store.songSlot()));
    const pattern: Pattern = { ...blankPattern(slot), name: '', bpm: song?.bpm ?? 124 };
    this.library.putPattern(pattern);
    this.store.selectPattern(slot);
    return pattern;
  }

  duplicatePattern(id: string): void {
    const copy = this.library.duplicatePattern(id);
    if (copy) {
      this.store.selectPattern(copy.slot);
    }
  }

  async askPatternName(pattern: Pattern): Promise<void> {
    const result = await this.askName({
      title: this.transloco.translate('editor.sound.renamePattern', { n: pad2(pattern.slot) }),
      name: pattern.name,
      max: 24,
      allowEmpty: true,
    });
    if (result) {
      this.library.updatePattern(pattern.id, { name: result.name });
    }
  }

  async removePattern(id: string): Promise<void> {
    const pattern = this.library.patterns().get(id);
    if (!pattern) {
      return;
    }
    const usage = this.library.patternUsage(id);
    const where = usage
      .map((entry) =>
        this.transloco.translate('editor.sound.usedInSong', {
          n: entry.uses,
          song: `${pad2(entry.slot)} ${entry.name}`.trim(),
        }),
      )
      .join(', ');
    const confirmed = await this.dialogs.confirmDanger({
      title: this.transloco.translate('editor.sound.removePatternTitle', {
        n: pad2(pattern.slot),
        name: patternLabel(pattern),
      }),
      message: usage.length
        ? this.transloco.translate('editor.sound.removePatternUsed', { where })
        : this.transloco.translate('editor.sound.removePatternUnused'),
      confirmLabel: this.transloco.translate('editor.sound.removePattern'),
    });
    if (!confirmed) {
      return;
    }
    this.removeWithUndo(
      () => {
        this.library.removePattern(id);
      },
      this.transloco.translate(
        usage.length
          ? 'editor.sound.toast.patternRemovedBlocks'
          : 'editor.sound.toast.patternRemoved',
        { n: pad2(pattern.slot), name: patternLabel(pattern) },
      ),
    );
  }

  async askName(data: InstrumentDialogData): Promise<InstrumentDialogResult | undefined> {
    return firstValueFrom(
      this.dialogs.open<InstrumentDialog, InstrumentDialogData, InstrumentDialogResult | undefined>(
        InstrumentDialog,
        {
          data,
          ariaLabel: data.title ?? this.transloco.translate('editor.sound.renameInstrument'),
        },
      ).closed,
    );
  }

  addInstrument(): void {
    const base = defaultInstrument('__preset__', 'preset');
    this.dialogs
      .open<NewInstrumentDialog, NewInstrumentDialogData, NewInstrumentResult>(
        NewInstrumentDialog,
        {
          width: '640px',
          ariaLabel: this.transloco.translate('editor.sound.newInstrument'),
          data: {
            play: (settings, note) => {
              this.player.preview({ ...base, ...settings }, note);
            },
          },
        },
      )
      .closed.subscribe((result: NewInstrumentResult) => {
        if (!result) {
          return;
        }
        const inst =
          result.kind === 'preset'
            ? this.library.addInstrument({
                name: result.preset.name,
                settings: result.preset.settings,
              })
            : this.library.addInstrument();
        this.store.selectInstrument(inst.id);
      });
  }

  duplicateInstrument(id: string): void {
    const copy = this.library.duplicateInstrument(id);
    if (copy) {
      this.store.selectInstrument(copy.id);
    }
  }

  async editInstrument(id: string): Promise<void> {
    const inst = this.library.instruments().get(id);
    if (!inst) {
      return;
    }
    const result = await this.askName({
      name: inst.name,
      colour: inst.colour,
      palette: this.palette(),
    });
    if (result) {
      this.library.updateInstrument(id, {
        name: result.name,
        colour: result.colour ?? inst.colour,
      });
    }
  }

  async removeInstrument(id: string): Promise<void> {
    const inst = this.library.instruments().get(id);
    if (!inst) {
      return;
    }
    const remove = (): void => {
      this.removeWithUndo(
        () => {
          this.library.removeInstrument(id);
        },
        this.transloco.translate('editor.sound.toast.instrumentRemoved', { name: inst.name }),
      );
      if (this.store.instrumentId() === id) {
        this.store.selectInstrument(null);
      }
    };
    const { patterns, sfx } = this.library.usedBy(id);
    if (patterns.length === 0 && sfx.length === 0) {
      remove();
      return;
    }
    const confirmed = await this.dialogs.confirmDanger({
      title: this.transloco.translate('editor.sound.removeInstrumentTitle', { name: inst.name }),
      message: this.transloco.translate('editor.sound.removeInstrumentMessage', {
        patterns: patterns.length,
        sfx: sfx.length,
      }),
      confirmLabel: this.transloco.translate('editor.sound.removeInstrumentConfirm'),
    });
    if (confirmed) {
      remove();
    }
  }
}
