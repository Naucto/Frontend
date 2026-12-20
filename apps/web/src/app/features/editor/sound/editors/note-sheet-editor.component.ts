import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  ElementRef,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  type ChangeItem,
  type DiffKind,
  midiToNoteName,
  type Note,
  type Pattern,
  PATTERN_BOUNDS,
  type SoundChange,
  type SoundFieldChange,
  type SoundNoteChange,
} from '@naucto/engine';
import {
  ButtonDirective,
  ChangeChipComponent,
  EmptyStateComponent,
  IconComponent,
  type IconName,
  LooksOnlyDirective,
  MarkComponent,
  NumberFieldComponent,
  ToggleButtonComponent,
  TooltipDirective,
  TransportComponent,
} from '@naucto/ui';

import { EditorPrefsStore } from '../../../../core/prefs/editor-prefs.store';
import { CanvasKeysComponent } from '../../../../shared/editing/canvas-keys.component';
import {
  type NoteMark,
  type NotePick,
  PianoRollComponent,
} from '../../../../shared/sound/piano-roll.component';
import { DiffStore } from '../../diff/diff.store';
import { DiffChangeComponent } from '../../diff/diff-change.component';
import { DiffValueComponent } from '../../diff/diff-value.component';
import { fieldText } from '../../diff/grid-fields';
import { ListenChoiceComponent } from '../controls/listen-choice.component';
import { MetronomeButtonComponent } from '../controls/metronome-button.component';
import { SoundHelpComponent } from '../controls/sound-help.component';
import { SoundUndoComponent } from '../controls/sound-undo.component';
import { SoundZoomComponent } from '../controls/sound-zoom.component';
import { InstrumentListComponent } from '../instrument-list.component';
import { OscilloscopeComponent } from '../oscilloscope.component';
import { MAX_ZOOM, MIN_ZOOM, SNAP_DIVISIONS, type SnapDivision } from '../sound.store';
import { SoundDeck } from '../sound-deck';
import { SoundPeersComponent } from '../sound-peers.component';
import { VoicesLaneComponent } from '../voices-lane.component';

interface Voice {
  id: string;
  name: string;
  colour: string;
  items: SoundNoteChange[];
  summary: string;
  look: string;
}

@Component({
  selector: 'nc-note-sheet-editor',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    ChangeChipComponent,
    DiffChangeComponent,
    DiffValueComponent,
    ListenChoiceComponent,
    EmptyStateComponent,
    IconComponent,
    NumberFieldComponent,
    ToggleButtonComponent,
    TransportComponent,
    InstrumentListComponent,
    OscilloscopeComponent,
    PianoRollComponent,
    VoicesLaneComponent,
    SoundPeersComponent,
    SoundHelpComponent,
    SoundUndoComponent,
    MetronomeButtonComponent,
    SoundZoomComponent,
    LooksOnlyDirective,
    MarkComponent,
    TooltipDirective,
    CanvasKeysComponent,
  ],
  templateUrl: './note-sheet-editor.component.html',
  host: { class: 'relative flex h-full min-h-0', '(keydown)': 'onKey($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class NoteSheetEditorComponent {
  readonly source = input.required<'patterns' | 'sfx'>();
  readonly sheet = input.required<Pattern>();
  readonly loop = input(false);
  readonly clearLabel = input.required<string>();
  readonly emptyTitle = input.required<string>();
  readonly emptyIcon = input.required<IconName>();
  readonly showVoices = input(true);
  /** What diff mode found changed in the sheet. */
  readonly changes = input<readonly ChangeItem[]>([]);
  readonly notesChange = output<Note[]>();
  readonly bpmChange = output<number>();
  readonly stepsChange = output<number>();
  readonly loopChange = output<boolean>();
  readonly cleared = output();

  protected readonly deck = inject(SoundDeck);
  protected readonly diff = inject(DiffStore);
  protected readonly store = this.deck.store;
  protected readonly BPM = PATTERN_BOUNDS.bpm;

  protected readonly playing = computed(() => this.deck.player.playing() === this.source());
  protected readonly head = computed(() => this.deck.player.heads[this.source()]());
  protected readonly zoom = computed(() =>
    this.source() === 'sfx' ? this.store.sfxZoom() : this.store.zoom(),
  );
  protected readonly MIN_ZOOM = MIN_ZOOM;
  protected readonly MAX_ZOOM = MAX_ZOOM;
  private readonly i18n = inject(TranslocoService);
  private readonly prefs = inject(EditorPrefsStore);
  private readonly keyboardToggle = viewChild<unknown, ElementRef<HTMLElement>>('keyboardToggle', {
    read: ElementRef,
  });
  /** The roll is driven from the keyboard: its cursor, its panel of keys, its words read out. */
  protected readonly keyboard = signal(false);
  /** What a screen reader says after a move of the keyboard cursor. */
  protected readonly spoken = signal('');

  protected readonly whole = computed(() =>
    this.changes().find((item): item is SoundChange => item.type === 'sound'),
  );
  private readonly fields = computed(() =>
    this.changes().filter((item): item is SoundFieldChange => item.type === 'sound-field'),
  );
  protected readonly bpm = computed(() => this.fields().find((change) => change.field === 'bpm'));
  protected readonly bpmWas = computed(() => {
    const change = this.bpm();
    return change && this.diff.isOpen(change) ? Number(change.before) : null;
  });
  /** The settings with no control of their own on the sheet: its name, its length. */
  protected readonly headFields = computed(() =>
    this.fields().filter((change) => change.field !== 'bpm'),
  );
  protected readonly notes = computed(() =>
    this.changes().filter((item): item is SoundNoteChange => item.type === 'sound-note'),
  );

  /** The changed notes, an instrument at a time. */
  protected readonly voices = computed<Voice[]>(() => {
    const byInstrument = new Map<string, SoundNoteChange[]>();
    for (const item of this.notes()) {
      const id = (item.before ?? item.after)?.instrument ?? '';
      byInstrument.set(id, [...(byInstrument.get(id) ?? []), item]);
    }
    return [...byInstrument].map(([id, items]) => {
      const open = items.some((item) => this.diff.isOpen(item));
      const fresh = items.every((item) => item.kind === 'NEW');
      return {
        id,
        items,
        ...this.instrumentOf(id),
        summary: this.summaryOf(items),
        look: !open
          ? 'bg-raised shadow-[inset_0_0_0_2px_var(--nc-line-strong)]'
          : fresh
            ? 'bg-jade-wash shadow-[inset_0_0_0_2px_var(--nc-jade)]'
            : 'bg-wash-orange shadow-[inset_0_0_0_2px_var(--nc-orange)]',
      };
    });
  });

  /** What the roll marks: the notes still to decide. */
  protected readonly noteMarks = computed<NoteMark[]>(() =>
    this.notes()
      .filter((item) => this.diff.isOpen(item))
      .map((item) => ({ key: item.key, before: item.before, after: item.after })),
  );
  protected readonly picked = signal<NotePick | null>(null);
  protected readonly pickedNote = computed(() => {
    const pick = this.picked();
    const item = pick && this.notes().find((each) => each.key === pick.key);
    const note = item && (item.after ?? item.before);
    if (!pick || !item || !note) {
      return null;
    }
    const names = [item.before, item.after].flatMap((each) =>
      each ? [midiToNoteName(each.pitch)] : [],
    );
    return {
      ...pick,
      item,
      ...this.instrumentOf(note.instrument),
      step: note.step + 1,
      text: [...new Set(names)].join(' → '),
    };
  });

  /** How many notes change, come and go. */
  protected summaryOf(items: readonly SoundNoteChange[]): string {
    const count = (kind: DiffKind, sign: string): string[] => {
      const held = items.filter((item) => item.kind === kind).length;
      return held ? [`${sign}${String(held)}`] : [];
    };
    return [...count('EDIT', '~'), ...count('NEW', '+'), ...count('DELETED', '\u2212')].join(' ');
  }

  private instrumentOf(id: string): { name: string; colour: string } {
    const instrument = this.deck.library.instruments().get(id);
    return {
      name: instrument?.name ?? id,
      colour: this.deck.palette()[instrument?.colour ?? 4] ?? '',
    };
  }

  protected readonly fieldText = fieldText;

  constructor() {
    effect(() => {
      const sheet = this.sheet();
      untracked(() => {
        this.deck.refreshSheet(this.source(), sheet);
      });
    });
  }

  protected play(): void {
    void this.deck.playSheet(this.source(), this.sheet(), this.loop());
  }

  protected setLoop(loop: boolean): void {
    this.loopChange.emit(loop);
    this.deck.player.setLoop(this.source(), loop);
  }

  protected onSeek(step: number): void {
    if (this.playing()) {
      this.deck.player.pause();
    }
    this.deck.player.heads[this.source()].set(step);
  }

  protected snapLabel(off: string): string {
    const snap = this.store.snap();
    return snap === 0 ? off : `1/${String(snap)}`;
  }

  protected cycleSnap(): void {
    const order: SnapDivision[] = [0, ...SNAP_DIVISIONS];
    const i = order.indexOf(this.store.snap());
    this.store.setSnap(order[(i + 1) % order.length] ?? 0);
  }

  protected setZoom(zoom: number): void {
    if (this.source() === 'sfx') {
      this.store.setSfxZoom(zoom);
    } else {
      this.store.setZoom(zoom);
    }
  }

  /** Escape left the roll's keyboard mode: back to the control the mode is turned on with. */
  protected onKeyboardLeft(): void {
    this.keyboardToggle()?.nativeElement.querySelector('button')?.focus();
  }

  protected onCursor(cell: { step: number; pitch: number; note: Note | null } | null): void {
    if (!cell) {
      this.spoken.set('');
      return;
    }
    this.spoken.set(
      this.i18n.translate(cell.note ? 'editor.keyboard.soundAtNote' : 'editor.keyboard.soundAt', {
        pitch: midiToNoteName(cell.pitch),
        // Counted from 1, as the ruler counts.
        step: Math.round((cell.step + 1) * 100) / 100,
        n: cell.note?.length ?? 0,
      }),
    );
  }

  protected onPointer(pointer: { x: number; y: number } | null): void {
    this.deck.presence.setCursor(
      pointer
        ? {
            tab: `sound:${this.source()}`,
            scope: this.sheet().id,
            x: Math.round(pointer.x * 100) / 100,
            y: Math.round(pointer.y * 100) / 100,
          }
        : null,
    );
  }

  protected onKey(event: KeyboardEvent): void {
    if (
      this.keyboard() &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      event.key.toLowerCase() === 'k'
    ) {
      this.prefs.setKeyHelp(!this.prefs.keyHelp());
      return;
    }
    const target = event.target as HTMLElement | null;
    if (event.key !== ' ' || target?.tagName === 'INPUT' || target?.closest('button')) {
      return;
    }
    event.preventDefault();
    if (this.playing()) {
      this.deck.player.pause();
    } else {
      this.play();
    }
  }
}
