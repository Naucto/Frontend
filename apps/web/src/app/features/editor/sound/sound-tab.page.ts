import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  untracked,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import type { SoundChange, SoundPart } from '@naucto/engine';
import {
  ButtonDirective,
  type DockLabels,
  DockPaneDirective,
  type DockWindow,
  DockWorkspaceComponent,
  focus,
  isBaseLayout,
  MarkComponent,
} from '@naucto/ui';

import { DiffStore } from '../diff/diff.store';
import { HostElectionService } from '../work-session/host-election.service';
import { InstrumentEditorComponent } from './editors/instrument-editor.component';
import { PatternEditorComponent } from './editors/pattern-editor.component';
import { SfxEditorComponent } from './editors/sfx-editor.component';
import { TimelineEditorComponent } from './editors/timeline-editor.component';
import { SOUND_WINDOWS, type SoundWindow } from './sound.store';
import { SoundDeck } from './sound-deck';

const ICONS = {
  timeline: 'list',
  patterns: 'grid',
  instruments: 'sliders',
  sfx: 'zap',
} as const satisfies Record<SoundWindow, DockWindow['icon']>;

/** SOUND tab: the timeline, patterns, instruments and SFX editors, each a window of its own. */
/** The part of the library each window edits. */
const WINDOW_PART: Record<SoundWindow, SoundPart> = {
  timeline: 'songs',
  patterns: 'patterns',
  instruments: 'instruments',
  sfx: 'sfx',
};

@Component({
  selector: 'nc-sound-tab-page',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    MarkComponent,
    DockWorkspaceComponent,
    DockPaneDirective,
    TimelineEditorComponent,
    PatternEditorComponent,
    InstrumentEditorComponent,
    SfxEditorComponent,
  ],
  providers: [SoundDeck],
  templateUrl: './sound-tab.page.html',
  host: { class: 'flex h-full min-h-0 flex-col', '(keydown)': 'onKey($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class SoundTabPage {
  protected readonly deck = inject(SoundDeck);
  private readonly diff = inject(DiffStore);
  protected readonly store = this.deck.store;
  private readonly election = inject(HostElectionService);
  private readonly transloco = inject(TranslocoService);

  private readonly windowTexts = toSignal(
    this.transloco.selectTranslateObject<Record<SoundWindow, string>>('editor.sound.window'),
  );
  private readonly dockTexts = toSignal(
    this.transloco.selectTranslateObject<Record<string, string>>('editor.sound.dock'),
  );
  protected readonly windows = computed<DockWindow[]>(() =>
    SOUND_WINDOWS.map((id) => ({
      id,
      icon: ICONS[id],
      title: this.windowTexts()?.[id] ?? id,
      count: this.countOf(id),
      peers: this.deck.presence
        .peersIn('sound', id)
        .map((peer) => ({ id: peer.clientId, name: peer.name, colour: peer.colour })),
    })),
  );
  protected readonly labels = computed<DockLabels>(() => {
    const texts = this.dockTexts() ?? {};
    const text = (key: string, title = ''): string =>
      (texts[key] ?? key).replace('{{title}}', title);
    return {
      popOut: (title) => text('popOut', title),
      dock: (title) => text('dock', title),
      addTab: text('addTab'),
      earlier: text('earlier'),
      later: text('later'),
      resize: text('resize'),
      fallback: text('fallback'),
      reset: text('reset'),
      empty: text('empty'),
      openHere: text('openHere'),
      floating: text('floating'),
      elsewhere: text('elsewhere'),
      drop: {
        left: text('dropLeft'),
        right: text('dropRight'),
        top: text('dropTop'),
        bottom: text('dropBottom'),
        tab: text('dropTab'),
        'edge-left': text('edgeLeft'),
        'edge-right': text('edgeRight'),
        'edge-top': text('edgeTop'),
        'edge-bottom': text('edgeBottom'),
      },
    };
  });
  private readonly openItem = computed(() => {
    switch (this.store.focus()) {
      case 'timeline':
        return `song:${String(this.store.songSlot())}`;
      case 'patterns':
        return `pattern:${String(this.store.patternSlot())}`;
      case 'instruments': {
        const id = this.deck.instrument()?.id;
        return id ? `instrument:${id}` : undefined;
      }
      case 'sfx':
        return `sfx:${String(this.store.sfxSlot())}`;
    }
  });
  protected readonly isBase = computed(() => isBaseLayout(this.store.layout(), SOUND_WINDOWS));

  constructor() {
    // What the assistant added is listed beside what there is.
    effect(() => {
      const shown = this.diff.shown();
      untracked(() => {
        this.deck.library.show(shown);
      });
    });
    // A change stepped to is opened in the window that holds it.
    effect(() => {
      const change = this.diff.current();
      untracked(() => {
        if (change && 'part' in change) {
          this.reveal(change);
        }
      });
    });
    effect(() => {
      this.deck.presence.setView({ tab: 'sound', pane: this.store.focus(), item: this.openItem() });
    });
    effect(() => {
      if (this.election.isHost() && this.deck.library.patterns().size > 0) {
        untracked(() => {
          this.deck.library.reconcilePatternSlots();
        });
      }
    });
  }

  /** What each window holds still to decide, counted as the rail counts. */
  private countOf(window: SoundWindow): number {
    const part = WINDOW_PART[window];
    return this.diff.on()
      ? this.diff.countOf(
          this.diff
            .itemsOf('sound')
            .filter(
              (item) =>
                'part' in item &&
                (item.part === part || (item.part === 'samples' && part === 'instruments')),
            ),
        )
      : 0;
  }

  private open(window: SoundWindow): void {
    this.store.setLayout(focus(this.store.layout(), window));
    this.store.setFocus(window);
  }

  private reveal({ part, id }: Pick<SoundChange, 'part' | 'id'>): void {
    switch (part) {
      case 'patterns': {
        const pattern = this.deck.library.patterns().get(id);
        if (pattern) {
          this.store.selectPattern(pattern.slot);
        }
        this.open('patterns');
        break;
      }
      case 'sfx':
        this.store.selectSfx(Number(id));
        this.open('sfx');
        break;
      case 'songs':
        this.store.selectSong(Number(id));
        this.open('timeline');
        break;
      case 'instruments':
      case 'samples': {
        const user = [...this.deck.library.instruments().values()].find(
          (each) => (part === 'samples' ? each.sampleId : each.id) === id,
        );
        if (user) {
          this.store.selectInstrument(user.id);
        }
        this.open('instruments');
        break;
      }
    }
  }

  protected setActive(window: string | null): void {
    if (window && (SOUND_WINDOWS as readonly string[]).includes(window)) {
      this.store.setFocus(window as SoundWindow);
    }
  }

  protected onKey(event: KeyboardEvent): void {
    if ((event.target as HTMLElement | null)?.tagName === 'INPUT') {
      return;
    }
    this.deck.undo.onKey(event);
  }
}
