import { NgTemplateOutlet } from '@angular/common';
import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  type ApiRegistry,
  defaultApis,
  defaultSfx,
  type EditableGame,
  exampleGame,
  type Note,
  notesCutAt,
  type Pattern,
  SPRITE_SIZE,
  stepsAfterEdit,
  type TutorialAssets,
} from '@naucto/engine';
import {
  ButtonDirective,
  IconComponent,
  MarkComponent,
  SwatchPickerComponent,
  type TabItem,
  TabsComponent,
  ToggleButtonComponent,
  ToggleComponent,
  ToolGroupComponent,
  TransportComponent,
} from '@naucto/ui';

import { EditorPrefsStore } from '../../core/prefs/editor-prefs.store';
import { CodeEditorComponent } from '../code/code-editor.component';
import { CanvasKeysComponent } from '../editing/canvas-keys.component';
import { EditorModeService } from '../editing/editor-mode.service';
import { injectKeysPick } from '../editing/keys-pick';
import { KeysPickComponent } from '../editing/keys-pick.component';
import { injectAutoRun } from '../game-screen/auto-run';
import { ConsoleLinesComponent } from '../game-screen/console-lines.component';
import { GameScreenComponent } from '../game-screen/game-screen.component';
import { RuntimeHostService } from '../game-screen/runtime-host.service';
import {
  MapCanvasComponent,
  type MapTool,
  mapToolItems,
  type TileRect,
} from '../pixel/map-canvas.component';
import type { Pt } from '../pixel/pixel-tools';
import { SheetAtlas } from '../pixel/sheet-atlas';
import { SheetPainter } from '../pixel/sheet-painter';
import { SheetViewComponent } from '../pixel/sheet-view.component';
import {
  type ArtTool,
  artToolItems,
  SpriteCanvasComponent,
  type SpriteRect,
  stepZoom,
} from '../pixel/sprite-canvas.component';
import { PianoRollComponent, type RollCell, soundCursorWords } from '../sound/piano-roll.component';
import { SoundPlayer } from '../sound/sound-player';

export type MiniEditorTab = 'code' | 'art' | 'map' | 'sound';

/** What a page hands the widget: the code of the game's main file and what its game holds besides. */
export interface MiniExample {
  lua: string;
  assets?: TutorialAssets | null;
}

/**
 * A change the widget types into its own code, to show that the game follows: the first group of
 * `find` is selected, then typed over with `text` a character at a time.
 */
export interface MiniTyping {
  find: RegExp;
  text: string;
}

/** The beats of the typing: a wait once seen, the selection held, a key, the game watched. */
const TYPING_MS = { start: 1200, select: 600, key: 230, watch: 2200 } as const;

/** The lines of output that fit under the screen without scrolling. */
const OUTPUT_LINES = 4;
/** Starts where a map of the usual 32 rows shows whole in the tab of either layout. */
/** The tools that draw and the pick: what a few lines of example need, in a narrow tab. */
const ART_TOOLS: readonly ArtTool[] = ['pen', 'fill', 'eyedropper'];
const MAP_TOOLS: readonly MapTool[] = ['stamp', 'fill', 'erase'];
const MAP_ZOOM = { min: 1, max: 4, start: 1 } as const;
/** Starts where a sound effect's sixteen steps and its END fit the narrow tab of either layout. */
const ROLL_ZOOM = { min: 0.5, max: 4, start: 0.75 } as const;

/**
 * The sprites the example draws, as one rectangle of cells: the part of the sheet it is about,
 * which the ART tab shows cropped. An example that draws none is about the starter's, so it is
 * every sprite drawn on the sheet.
 */
function exampleRegion(game: EditableGame, example: MiniExample): SpriteRect {
  const { spritesPerRow, spriteRows } = game.geometry;
  const drawn = Object.keys(example.assets?.sprites ?? {}).map(Number);
  const sprites = drawn.length
    ? drawn
    : Array.from({ length: spritesPerRow * spriteRows }, (_, index) => index).filter(
        (index) => !game.isSpriteEmpty(index),
      );
  if (!sprites.length) {
    return { x: 0, y: 0, w: 2, h: 2 };
  }
  const cells = sprites.map((index) => {
    const { x, y } = game.spriteOrigin(index);
    return { x: x / SPRITE_SIZE, y: y / SPRITE_SIZE };
  });
  const left = Math.min(...cells.map((cell) => cell.x));
  const top = Math.min(...cells.map((cell) => cell.y));
  return {
    x: left,
    y: top,
    w: Math.max(...cells.map((cell) => cell.x)) - left + 1,
    h: Math.max(...cells.map((cell) => cell.y)) - top + 1,
  };
}

/**
 * A small editor for one example game, for a page that teaches: the tabs the page asks for, the
 * game running beside them and what it printed. It is not the editor: its game is built from the
 * example on a document of its own, nobody else edits it, nothing is saved, and Reset builds it
 * again. It runs with no network.
 *
 * Several may sit on one page. Each has its own runtime, so none takes the engine of an editor it
 * is shown in, and its own mode. It plays once it is first seen if `autoplay`, pauses while
 * scrolled away and goes on when back.
 *
 * Laid out wide, the screen's column is `--mini-screen` across and the tab `--mini-height` high,
 * for a page with more room than an article's column.
 */
@Component({
  selector: 'nc-mini-editor',
  imports: [
    NgTemplateOutlet,
    TranslocoDirective,
    ButtonDirective,
    IconComponent,
    MarkComponent,
    SwatchPickerComponent,
    TabsComponent,
    ToggleButtonComponent,
    ToggleComponent,
    ToolGroupComponent,
    TransportComponent,
    CanvasKeysComponent,
    KeysPickComponent,
    CodeEditorComponent,
    ConsoleLinesComponent,
    GameScreenComponent,
    MapCanvasComponent,
    PianoRollComponent,
    SheetViewComponent,
    SpriteCanvasComponent,
  ],
  providers: [EditorModeService, RuntimeHostService],
  templateUrl: './mini-editor.component.html',
  host: { class: 'block @container' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiniEditorComponent {
  readonly example = input.required<MiniExample>();
  readonly tabs = input<readonly MiniEditorTab[]>(['code']);
  /** The tab shown first; the first of `tabs` when left out or not among them. */
  readonly open = input<MiniEditorTab>();
  readonly autoplay = input(true, { transform: booleanAttribute });
  /**
   * Typed one after the other, round and round, while the widget is seen with its CODE tab open,
   * until the visitor presses, types or focuses anything in it: then it stops for good.
   */
  readonly typing = input<readonly MiniTyping[]>([]);

  private readonly i18n = inject(TranslocoService);
  private readonly prefs = inject(EditorPrefsStore);
  protected readonly runtime = inject(RuntimeHostService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  /** Every API a game is written against but the network: an example plays alone. */
  protected readonly apis: ApiRegistry = Object.fromEntries(
    Object.entries(defaultApis()).filter(([namespace]) => namespace !== 'net'),
  );
  protected readonly outputLines = OUTPUT_LINES;

  protected readonly game = linkedSignal(() => exampleGame(this.example()));
  protected readonly tab = linkedSignal<MiniEditorTab>(() => {
    const open = this.open();
    return open && this.tabs().includes(open) ? open : (this.tabs()[0] ?? 'code');
  });
  protected readonly tabItems = computed<TabItem<MiniEditorTab>[]>(() =>
    this.tabs().map((value) => ({
      value,
      label: this.i18n.translate(`miniEditor.tab.${value}`),
    })),
  );
  protected readonly autoRun = signal(true);

  protected readonly code = computed(() => this.game().entryFile ?? null);
  protected readonly palette = computed(() => this.game().palette);
  protected readonly paletteSlots = computed(() => this.palette().map((_, slot) => slot));

  /** Made only for a page that shows a sheet: each holds a canvas the size of the sheet. */
  protected readonly drawn = computed(() => {
    const game = this.game();
    if (!this.tabs().includes('art') && !this.tabs().includes('map')) {
      return null;
    }
    return untracked(() => ({ painter: new SheetPainter(game), atlas: new SheetAtlas(game) }));
  });

  /** The canvas in hand is driven from the keyboard; one at a time, since one tab shows. */
  protected readonly keyboard = signal(false);
  /** What a screen reader says after a move of the keyboard cursor. */
  protected readonly spoken = signal('');
  private readonly keyboardToggle = viewChild<unknown, ElementRef<HTMLElement>>('keyboardToggle', {
    read: ElementRef,
  });
  private readonly toolGroup = viewChild<unknown, ElementRef<HTMLElement>>('toolGroup', {
    read: ElementRef,
  });
  private readonly codeEditor = viewChild(CodeEditorComponent);
  private readonly artCanvas = viewChild(SpriteCanvasComponent);
  private readonly mapCanvas = viewChild(MapCanvasComponent);

  protected readonly region = computed(() => exampleRegion(this.game(), this.example()));
  protected readonly colour = signal(7);
  /** The palette T opens beside the keyboard cursor, so a colour is chosen without leaving the canvas. */
  protected readonly colourPick = injectKeysPick({
    keyboard: this.keyboard,
    value: () => this.colour(),
    restore: (colour) => {
      this.colour.set(colour);
    },
    focus: '[aria-pressed="true"]',
    resume: () => this.artCanvas()?.enterKeyboard(),
    leave: () => {
      this.keyboard.set(false);
    },
  });
  protected readonly artTool = signal<ArtTool>('pen');
  protected readonly artTools = computed(() =>
    artToolItems((key) => this.i18n.translate(key)).filter((tool) =>
      ART_TOOLS.includes(tool.value),
    ),
  );

  protected readonly brush = linkedSignal<TileRect>(() => ({ ...this.region(), w: 1, h: 1 }));
  /** The tile picker T opens beside the keyboard cursor, so a tile is chosen without leaving the map. */
  protected readonly tilePick = injectKeysPick({
    keyboard: this.keyboard,
    value: () => this.brush(),
    restore: (brush) => {
      this.brush.set(brush);
    },
    focus: 'svg',
    resume: () => this.mapCanvas()?.enterKeyboard(),
    leave: () => {
      this.keyboard.set(false);
    },
  });
  protected readonly mapTool = signal<MapTool>('stamp');
  protected readonly mapZoom = signal<number>(MAP_ZOOM.start);
  protected readonly mapTools = computed(() =>
    mapToolItems((key) => this.i18n.translate(key)).filter((tool) =>
      MAP_TOOLS.includes(tool.value),
    ),
  );
  protected readonly toolKeys = computed(() => {
    const group = this.toolGroup()?.nativeElement;
    const tools = this.tab() === 'art' ? this.artTools() : this.mapTools();
    return group ? { group, keys: tools.map((tool) => tool.key) } : null;
  });

  /** Read again whenever the game's sound library changes, which no signal of the game says. */
  private readonly soundVersion = signal(0);
  /** The example's first sound effect, the one the SOUND tab edits. */
  private readonly sfxSlot = computed(() => {
    this.soundVersion();
    const slots = [...this.game().getSfx().keys()].map(Number).filter(Number.isInteger);
    return slots.length ? Math.min(...slots) : 0;
  });
  private readonly sfx = computed(() => {
    this.soundVersion();
    return this.game().getSfx().get(String(this.sfxSlot())) ?? defaultSfx();
  });
  protected readonly sfxSheet = computed<Pattern>(() => ({
    ...this.sfx(),
    id: `sfx-${String(this.sfxSlot())}`,
    slot: this.sfxSlot(),
  }));
  protected readonly instruments = computed(() => {
    this.soundVersion();
    return this.game().getInstruments();
  });
  /** What a new note is played on: the instrument the sound effect already uses. */
  protected readonly instrumentId = computed(
    () => this.sfx().notes[0]?.instrument ?? [...this.instruments().keys()][0] ?? null,
  );
  protected readonly rollZoom = signal<number>(ROLL_ZOOM.start);
  protected readonly player = computed(() => {
    const game = this.game();
    return this.tabs().includes('sound') ? untracked(() => new SoundPlayer(game)) : null;
  });

  /** On screen, by any part of it. */
  private readonly visible = signal(false);
  private pausedByHiding = false;

  /** The run of the typing under way; a run whose token is no longer this one stops. */
  private typingRun: object | null = null;
  private typingStep = 0;
  private readonly touched = signal(false);

  constructor() {
    effect((onCleanup) => {
      const game = this.game();
      onCleanup(() => {
        game.destroy();
      });
    });
    effect((onCleanup) => {
      const drawn = this.drawn();
      onCleanup(() => {
        drawn?.painter.destroy();
        drawn?.atlas.destroy();
      });
    });
    effect((onCleanup) => {
      const player = this.player();
      onCleanup(() => {
        player?.destroy();
      });
    });
    effect((onCleanup) => {
      const game = this.game();
      onCleanup(
        game.onSoundLibraryChange(() => {
          this.soundVersion.update((version) => version + 1);
        }),
      );
    });
    // A canvas left in keyboard mode is gone with its tab.
    effect(() => {
      this.tab();
      this.keyboard.set(false);
      this.spoken.set('');
    });
    effect(() => {
      const player = this.player();
      const sheet = this.sfxSheet();
      untracked(() => player?.refreshSheet('sfx', sheet));
    });

    injectAutoRun(
      () => this.game().codeFiles,
      () => this.runtime,
      this.autoRun,
      (reloaded) => {
        // A halted game reloaded while scrolled away runs again, unseen.
        if (!this.visible() && reloaded.state() === 'running') {
          reloaded.pause();
          this.pausedByHiding = true;
        }
      },
    );

    let seen = false;
    const observer =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(([entry]) => {
            this.visible.set(entry?.isIntersecting ?? false);
          });
    if (observer) {
      observer.observe(this.host.nativeElement);
      inject(DestroyRef).onDestroy(() => {
        observer.disconnect();
      });
    } else {
      this.visible.set(true);
    }
    // Paused while away and resumed only if the pause was ours. Played the first time it is seen:
    // a page of several examples runs the one being read, not every one it holds.
    effect(() => {
      const visible = this.visible();
      untracked(() => {
        if (!visible) {
          if (this.runtime.state() === 'running') {
            this.runtime.pause();
            this.pausedByHiding = true;
          }
          return;
        }
        if (!seen) {
          seen = true;
          if (this.autoplay() && this.runtime.state() === 'idle') {
            this.runtime.play();
          }
        } else if (this.pausedByHiding) {
          this.pausedByHiding = false;
          this.runtime.resume();
        }
      });
    });

    // The typing writes through the editor and makes none of these events: they are the visitor's.
    const host = this.host.nativeElement;
    const touch = (): void => {
      this.touched.set(true);
    };
    for (const type of ['pointerdown', 'keydown', 'focusin']) {
      host.addEventListener(type, touch, true);
    }
    inject(DestroyRef).onDestroy(() => {
      this.typingRun = null;
      for (const type of ['pointerdown', 'keydown', 'focusin']) {
        host.removeEventListener(type, touch, true);
      }
    });
    effect(() => {
      const typing = this.visible() && !this.touched() && this.typing().length > 0;
      untracked(() => {
        if (!typing) {
          this.typingRun = null;
        } else if (!this.typingRun) {
          const run = {};
          this.typingRun = run;
          void this.type(run);
        }
      });
    });
  }

  private async type(run: object): Promise<void> {
    const wait = (ms: number): Promise<boolean> =>
      new Promise((resolve) => {
        setTimeout(() => {
          resolve(this.typingRun === run);
        }, ms);
      });
    if (!(await wait(TYPING_MS.start))) {
      return;
    }
    for (;;) {
      const steps = this.typing();
      const step = steps[this.typingStep % steps.length];
      const editor = this.codeEditor();
      const at = step
        ? new RegExp(step.find.source, `${step.find.flags.replace('d', '')}d`).exec(
            this.code()?.text.toString() ?? '',
          )?.indices?.[1]
        : undefined;
      if (step && editor && at) {
        const [from, to] = at;
        editor.typeAt(from, to);
        if (!(await wait(TYPING_MS.select))) {
          return;
        }
        for (let typed = 0; typed < step.text.length; typed++) {
          editor.typeAt(from + typed, typed ? from + typed : to, step.text.charAt(typed));
          if (!(await wait(TYPING_MS.key))) {
            return;
          }
        }
        this.typingStep++;
      }
      if (!(await wait(TYPING_MS.watch))) {
        return;
      }
    }
  }

  /** A game mounted after the first sight, which is Reset's, starts as the first one did. */
  protected onMounted(): void {
    if (this.autoplay() && this.visible()) {
      this.runtime.play();
    }
  }

  protected reset(): void {
    this.player()?.stop('sfx');
    this.game.set(exampleGame(this.example()));
  }

  protected setTab(tab: MiniEditorTab | undefined): void {
    if (tab) {
      this.tab.set(tab);
    }
  }

  /** Escape left the canvas's keyboard mode: back to the control the mode is turned on with. */
  protected onKeyboardLeft(): void {
    this.keyboardToggle()?.nativeElement.querySelector('button')?.focus();
  }

  /** K shows or hides the panel of keys, a tool's letter takes it, as in the editor's tabs. */
  protected onCanvasKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const key = event.key.toUpperCase();
    if (this.keyboard() && key === 'K') {
      this.prefs.setKeyHelp(!this.prefs.keyHelp());
      return;
    }
    const pick =
      this.tab() === 'art' ? this.colourPick : this.tab() === 'map' ? this.tilePick : null;
    if (this.keyboard() && key === 'T' && pick) {
      event.preventDefault();
      pick.open();
      return;
    }
    if (this.tab() === 'art') {
      const tool = this.artTools().find((item) => item.key === key);
      if (tool) {
        this.artTool.set(tool.value);
      }
    } else if (this.tab() === 'map') {
      const tool = this.mapTools().find((item) => item.key === key);
      if (tool) {
        this.mapTool.set(tool.value);
      }
    }
  }

  protected onArtHover(point: Pt | null): void {
    if (!point || !this.keyboard()) {
      return;
    }
    const colour = this.game().sheets[0]?.getPixel(point.x, point.y) ?? 0;
    this.spoken.set(
      this.i18n.translate('editor.keyboard.artAt', {
        x: point.x,
        y: point.y,
        col: String(colour).padStart(2, '0'),
      }),
    );
  }

  protected onMapHover(point: Pt | null): void {
    if (!point || !this.keyboard()) {
      return;
    }
    this.spoken.set(
      this.i18n.translate('editor.keyboard.mapAt', {
        x: point.x,
        y: point.y,
        spr: this.game().maps[0]?.getTile(point.x, point.y) ?? 0,
      }),
    );
  }

  protected zoomMap(delta: number): void {
    this.mapZoom.update((zoom) => stepZoom(zoom, delta, MAP_ZOOM.min, MAP_ZOOM.max));
  }

  protected zoomRoll(step: 1 | -1): void {
    this.rollZoom.update((zoom) =>
      Math.min(ROLL_ZOOM.max, Math.max(ROLL_ZOOM.min, zoom * 2 ** step)),
    );
  }

  protected onSoundCursor(cell: RollCell | null): void {
    this.spoken.set(soundCursorWords((key, params) => this.i18n.translate(key, params), cell));
  }

  protected setNotes(notes: Note[]): void {
    const sfx = this.sfx();
    this.game().setSfx(this.sfxSlot(), { ...sfx, notes, steps: stepsAfterEdit(sfx, notes) });
  }

  /** The end moved: what starts past it goes, and what runs past it is cut there. */
  protected setSteps(steps: number): void {
    const sfx = this.sfx();
    this.game().setSfx(this.sfxSlot(), {
      ...sfx,
      steps,
      notes: notesCutAt(sfx.notes, steps),
    });
  }

  protected playSfx(): void {
    void this.player()?.playSheet('sfx', this.sfxSheet(), false);
  }

  protected audition(event: { instrument: string; pitch: number }): void {
    const instrument = this.instruments().get(event.instrument);
    if (instrument) {
      this.player()?.preview(instrument, event.pitch, 0.3);
    }
  }

  protected holdKey(event: { instrument: string; pitch: number }): void {
    const instrument = this.instruments().get(event.instrument);
    if (instrument) {
      this.player()?.holdKey(instrument, event.pitch);
    }
  }
}
