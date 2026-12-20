import { UpperCasePipe } from '@angular/common';
import { ElementRef } from '@angular/core';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  Injector,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { FIRST_SHEET_ID, MAX_SHEET_SIZE, type ResizePreview, SIZE_STEP } from '@naucto/engine';
import { BUBBLEGUM_16, PICO8_PALETTE, SPRITE_SIZE } from '@naucto/engine';
import { type Transform } from '@naucto/engine';
import { type GridSizeChange, type PaletteChange, type SheetFlagsChange } from '@naucto/engine';
import {
  BitFlagsComponent,
  ButtonDirective,
  ChangeChipComponent,
  type ChangeKind,
  DialogService,
  HelpDotComponent,
  IconComponent,
  KeycapComponent,
  LooksOnlyDirective,
  MarkComponent,
  PanelColumnComponent,
  PopoverDirective,
  PopoverPanelComponent,
  SectionComponent,
  SegmentedComponent,
  type SegmentOption,
  SliderComponent,
  SwatchPickerComponent,
  type TabItem,
  TabPanelDirective,
  TabsComponent,
  ToggleButtonComponent,
  ToolGroupComponent,
  type ToolItem,
} from '@naucto/ui';

import { EditorPrefsStore } from '../../../core/prefs/editor-prefs.store';
import { CanvasKeysComponent } from '../../../shared/editing/canvas-keys.component';
import { EditorModeService } from '../../../shared/editing/editor-mode.service';
import { collectionsSignal } from '../../../shared/pixel/collections.signal';
import { geometrySignal } from '../../../shared/pixel/geometry.signal';
import { type Pt } from '../../../shared/pixel/pixel-tools';
import { SheetPainter } from '../../../shared/pixel/sheet-painter';
import { SheetViewComponent } from '../../../shared/pixel/sheet-view.component';
import {
  ART_LOOKING_TOOLS,
  type ArtTool,
  MAX_ZOOM,
  MIN_ZOOM,
  SpriteCanvasComponent,
} from '../../../shared/pixel/sprite-canvas.component';
import { TransformBarComponent } from '../../../shared/pixel/transform-bar.component';
import { injectCollectionActions } from '../collection-actions';
import { type DiffLens, DiffStore } from '../diff/diff.store';
import { DiffChangeComponent } from '../diff/diff-change.component';
import { DiffValueComponent } from '../diff/diff-value.component';
import { fieldsOf } from '../diff/grid-fields';
import { SheetDiffLayerComponent } from '../diff/sheet-diff-layer.component';
import { SizeMarkComponent } from '../diff/size-mark.component';
import { WholeMarkComponent } from '../diff/whole-mark.component';
import { logZoomScale } from '../log-zoom-scale';
import {
  type SizeCost,
  SizeDialog,
  type SizeDialogData,
  type SizeDialogResult,
} from '../size.dialog';
import { ClipboardStore } from '../state/clipboard.store';
import { PANEL_WIDTH } from '../state/editor-ui.store';
import { injectUndo } from '../state/undo-scope';
import { PresenceSurfaceComponent } from '../work-session/presence-surface.component';
import { SessionPresenceService } from '../work-session/session-presence.service';
import { WorkSessionService } from '../work-session/work-session.service';
import { ArtStore } from './art.store';
import { PaletteEditorComponent } from './palette-editor.component';

const ZOOM_SCALE = logZoomScale(MIN_ZOOM, MAX_ZOOM);
const PRESETS: { name: string; colours: readonly string[] }[] = [
  { name: 'Bubblegum 16', colours: BUBBLEGUM_16 },
  { name: 'PICO-8', colours: PICO8_PALETTE },
];

/** ART tab: the sheet and the tools on the left, sheet map / flags / palette panel on the right. */
@Component({
  selector: 'nc-art-tab-page',
  imports: [
    KeycapComponent,
    ChangeChipComponent,
    DiffChangeComponent,
    DiffValueComponent,
    SizeMarkComponent,
    WholeMarkComponent,
    SegmentedComponent,
    SheetDiffLayerComponent,
    UpperCasePipe,
    TranslocoDirective,
    ButtonDirective,
    IconComponent,
    LooksOnlyDirective,
    MarkComponent,
    PanelColumnComponent,
    SectionComponent,
    TabPanelDirective,
    TabsComponent,
    HelpDotComponent,
    BitFlagsComponent,
    SwatchPickerComponent,
    SliderComponent,
    ToggleButtonComponent,
    ToolGroupComponent,
    PopoverDirective,
    PopoverPanelComponent,
    PaletteEditorComponent,
    SheetViewComponent,
    SpriteCanvasComponent,
    TransformBarComponent,
    CanvasKeysComponent,
    PresenceSurfaceComponent,
  ],
  templateUrl: './art-tab.page.html',
  host: { class: 'block h-full', '(keydown)': 'onKey($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class ArtTabPage {
  protected readonly PANEL_WIDTH = PANEL_WIDTH;
  protected readonly session = inject(WorkSessionService);
  protected readonly mode = inject(EditorModeService);
  protected readonly presence = inject(SessionPresenceService);
  protected readonly art = inject(ArtStore);
  private readonly clipboard = inject(ClipboardStore);
  private readonly i18n = inject(TranslocoService);
  private readonly dialogs = inject(DialogService);
  protected readonly painter = new SheetPainter(this.session.game);
  protected readonly diff = inject(DiffStore);
  protected readonly prefs = inject(EditorPrefsStore);
  /** The same sheet, drawn from what diff mode shows: the changes as they would land. */
  private readonly viewPainter = new SheetPainter(this.diff.viewGame);
  protected readonly shownPainter = computed(() =>
    this.diff.shown() === this.diff.viewGame ? this.viewPainter : this.painter,
  );
  /** The whole sheet in hand, which the small sheet map always shows. */
  protected readonly sheetFrame = computed(() => {
    const sheet = this.sheet();
    return { x: 0, y: 0, w: sheet?.width ?? 128, h: sheet?.height ?? 128 };
  });
  private readonly ownChanges = computed(() =>
    this.diff.itemsOf('art').filter((change) => change.container === `art:${this.art.sheetId()}`),
  );
  /** The sheet in hand, where it is added or removed whole. */
  protected readonly whole = computed(() => this.diff.gridWhole(`art:${this.art.sheetId()}`));
  /** Its changes, where it is on both sides: they are decided together in the panel. */
  protected readonly entryChanges = computed(() => (this.whole() ? [] : this.ownChanges()));
  protected readonly wholeKind = computed(() => {
    const whole = this.whole();
    return whole && this.diff.isOpen(whole) ? whole.kind : null;
  });
  protected readonly sizeChange = computed(() =>
    this.ownChanges().find(
      (change): change is GridSizeChange =>
        change.type === 'sheet-size' && this.diff.isOpen(change),
    ),
  );
  /** The size and the name of the sheet in hand, where they change. */
  protected readonly sheetFields = computed(() => fieldsOf(this.ownChanges()));
  /** The flags of the sprite in hand, where they change: shown in the panel, beside the sheet. */
  protected readonly flagsChange = computed(() =>
    this.ownChanges().find(
      (change): change is SheetFlagsChange =>
        change.type === 'sheet-flags' &&
        change.col === this.art.region().x &&
        change.row === this.art.region().y,
    ),
  );
  protected readonly flagsWas = computed(() => {
    const change = this.flagsChange();
    return change && this.diff.isOpen(change) ? change.before : null;
  });
  protected readonly changedBits = computed(() => {
    const change = this.flagsChange();
    return change
      ? [0, 1, 2, 3, 4, 5, 6, 7]
          .filter((bit) => (change.before ^ change.after) & (1 << bit))
          .map((bit) => ({ n: bit, on: (change.after & (1 << bit)) !== 0 }))
      : [];
  });
  protected readonly lenses = computed<SegmentOption<DiffLens>[]>(() => [
    { value: 'before', label: this.i18n.translate('editor.diff.before') },
    { value: 'after', label: this.i18n.translate('editor.diff.after') },
    { value: 'diff', label: this.i18n.translate('editor.diff.toggle') },
  ]);
  protected readonly colourSides = computed<SegmentOption<'before' | 'after'>[]>(() => [
    { value: 'before', label: this.i18n.translate('editor.diff.before') },
    { value: 'after', label: this.i18n.translate('editor.diff.after') },
  ]);

  protected colourSide(change: PaletteChange): 'before' | 'after' {
    return this.diff.colourBefore().has(change.index) ? 'before' : 'after';
  }

  protected setColourSide(change: PaletteChange, side: 'before' | 'after' | undefined): void {
    this.diff.colourBefore.update((held) => {
      const next = new Set(held);
      if (side === 'before') {
        next.add(change.index);
      } else {
        next.delete(change.index);
      }
      return next;
    });
  }

  protected pickCell(cell: { col: number; row: number }): void {
    this.art.setRegion({ x: cell.col, y: cell.row, w: 1, h: 1 });
  }

  private readonly paletteChanges = computed(
    () =>
      new Map(
        this.diff
          .itemsOf('art')
          .flatMap((change) =>
            change.type === 'palette' ? [[change.index, change] as const] : [],
          ),
      ),
  );
  protected readonly allColours = computed(() => [...this.paletteChanges().values()]);
  /** The change of the colour in hand. */
  protected readonly paletteChange = computed(() => this.paletteChanges().get(this.art.colour()));
  protected readonly paletteChanged = computed(() =>
    [...this.paletteChanges().values()]
      .filter((change) => this.diff.decisionOf(change.key) === 'pending')
      .map((change) => change.index),
  );
  protected readonly geometry = geometrySignal(signal(this.session.game));
  /** Ticks when the document's sheets change, so everything derived from them agrees. */
  private readonly sheetsVersion = collectionsSignal(signal(this.session.game));
  /**
   * The sheet being drawn on, by name where it has one and by number where it has not.
   *
   * A sheet is born nameless, so the number is not a fallback for a mistake: it is what most sheets
   * are called.
   */
  protected readonly sheetTitle = computed(() => {
    // Read so a rename reaches the bandeau: the sheet list is a plain array off the document, and
    // nothing about reading it again would tell this it has changed.
    this.sheetsVersion();
    const sheets = this.session.game.sheets;
    const at = sheets.findIndex((candidate) => candidate.id === this.art.sheetId());
    const sheet = sheets[at] ?? sheets[0];
    // An unnamed sheet holds the empty string, which `??` alone would hand back as a name.
    const name = sheet?.name ?? '';
    const called = name === '' ? `#${String((at === -1 ? 0 : at) + 1)}` : name;

    return this.i18n.translate('editor.art.tilesetTitle', { name: called });
  });

  protected readonly sheetTabs = computed<TabItem<string>[]>(() => {
    this.geometry();
    this.sheetsVersion();
    const game = this.diff.shown();
    const changes = this.diff.itemsOf('art');
    const kindOf = (id: string): ChangeKind | undefined => {
      const own = changes.filter((change) => change.container === `art:${id}`);
      return (
        own.find((change) => change.type === 'sheet')?.kind ?? (own.length ? 'EDIT' : undefined)
      );
    };
    return game.sheets.map((sheet, i) => ({
      value: sheet.id,
      label: sheet.name,
      index: i + 1,
      colour: sheet.colour === null ? undefined : game.palette[sheet.colour],
      change: kindOf(sheet.id),
    }));
  });
  /** The sheet the tabs chose. Everything the panel shows is about this one. */
  protected readonly sheet = computed(() => {
    this.geometry();
    this.sheetsVersion();
    this.diff.decisions();
    const sheets = this.diff.shown().sheets;
    return sheets.find((sheet) => sheet.id === this.art.sheetId()) ?? sheets[0];
  });
  /** Sheets keep their pixels and flags nested under the sheet collection, and an undo manager
   * reaches nested types only through a type in its scope. */
  protected readonly undo = injectUndo([
    this.session.game.paletteArray,
    this.session.game.sheetsMap,
    this.session.game.mapsMap,
    this.session.game.codeFiles,
    this.session.game.meta,
  ]);
  protected readonly sheets = injectCollectionActions({
    list: () => this.session.game.sheets,
    add: () => {
      const { sheetWidth, sheetHeight } = this.geometry();
      this.session.game.addSheet('', sheetWidth, sheetHeight);
    },
    remove: (id) => {
      this.session.game.removeSheet(id);
    },
    describe: (id, name, colour) => {
      this.session.game.describeSheet(id, name, colour);
    },
    selected: () => this.art.sheetId(),
    select: (id) => {
      this.art.setSheet(id);
    },
    fallbackId: FIRST_SHEET_ID,
    palette: () => this.session.game.palette,
    keys: {
      dialog: 'editor.art.sheetDialog',
      deleteTitle: 'editor.art.deleteSheetTitle',
      deleteMessage: 'editor.art.deleteSheetMessage',
      deleteConfirm: 'editor.art.deleteSheet',
    },
  });
  protected readonly presetList = PRESETS;
  protected readonly defaultPalette = BUBBLEGUM_16;

  protected readonly zoom = computed(() => this.canvas()?.zoom() ?? 1);
  protected readonly hover = signal<{ x: number; y: number; col: number } | null>(null);
  /** Copy has no button state to carry: with nothing selected it takes the region, which is always
   * there. Paste has one, because a clip of colours is not a clip of tiles. */
  protected readonly canPaste = computed(() => this.clipboard.take('pixels') !== null);
  private readonly flagsVersion = signal(0);
  private readonly canvas = viewChild<SpriteCanvasComponent>('canvas');
  private readonly injector = inject(Injector);
  /** The palette T opens beside the keyboard cursor, so a colour is chosen without leaving the canvas. */
  protected readonly picking = signal(false);
  private readonly picker = viewChild<ElementRef<HTMLElement>>('picker');
  /** The colour the palette opened on, which Escape puts back. */
  private pickedFrom = 0;
  private readonly keyboardToggle = viewChild<unknown, ElementRef<HTMLElement>>('keyboardToggle', {
    read: ElementRef,
  });
  /** The canvas is driven from the keyboard: its cursor, its panel of keys, its words read out. */
  protected readonly keyboard = signal(false);
  private readonly toolGroup = viewChild<unknown, ElementRef<HTMLElement>>('toolGroup', {
    read: ElementRef,
  });
  /** What the keyboard mode shows under the tools: each one's key. */
  protected readonly toolKeys = computed(() => {
    const group = this.toolGroup()?.nativeElement;
    return group ? { group, keys: this.tools().map((tool) => tool.key) } : null;
  });
  /** What a screen reader says after a move of the keyboard cursor. */
  protected readonly spoken = signal('');
  private readonly preview = viewChild<ElementRef<HTMLCanvasElement>>('preview');

  /** The region in sheet pixels — what the preview shows and what the flags are written over. */
  protected readonly regionPx = computed(() => {
    const region = this.art.region();
    return {
      x: region.x * SPRITE_SIZE,
      y: region.y * SPRITE_SIZE,
      w: region.w * SPRITE_SIZE,
      h: region.h * SPRITE_SIZE,
    };
  });
  protected readonly zoomAt = computed(() => ZOOM_SCALE.positionOf(this.zoom()));
  protected readonly zoomLabel = computed(() =>
    Number.isInteger(this.zoom()) ? String(this.zoom()) : this.zoom().toFixed(1),
  );
  /** Scaled by a whole factor up to the preview box: a 1:1 8×8 preview is too small to judge. */
  protected readonly previewCss = computed(() => {
    const { w, h } = this.regionPx();
    const scale = Math.max(1, Math.floor(50 / Math.max(w, h)));
    return { w: Math.min(50, w * scale), h: Math.min(50, h * scale) };
  });
  protected readonly palette = computed(() => {
    this.painter.version();
    this.diff.decisions();
    return this.diff.shown().palette;
  });
  protected readonly paletteSlots = computed(() => this.palette().map((_, slot) => slot));
  protected readonly flags = computed(() => {
    this.flagsVersion();
    return this.sheet()?.getFlag(this.spriteNumber()) ?? 0;
  });
  /** The region's first cell as a sprite number, which counts from the sheet's own first. */
  protected readonly spriteNumber = computed(() => (this.sheet()?.base ?? 0) + this.art.sprite());
  /** The tool in hand. Where the sheet is only looked at, one that paints gives way to the pick. */
  protected readonly tool = computed<ArtTool>(() =>
    this.mode.canWrite() || ART_LOOKING_TOOLS.includes(this.art.tool())
      ? this.art.tool()
      : 'eyedropper',
  );
  private readonly toolList = computed<ToolItem<ArtTool>[]>(() => [
    { value: 'pen', icon: 'edit', label: this.i18n.translate('editor.art.tools.pen'), key: 'P' },
    {
      value: 'fill',
      icon: 'paint-bucket',
      label: this.i18n.translate('editor.art.tools.fill'),
      key: 'F',
    },
    { value: 'line', icon: 'line', label: this.i18n.translate('editor.art.tools.line'), key: 'L' },
    { value: 'rect', icon: 'frame', label: this.i18n.translate('editor.art.tools.rect'), key: 'R' },
    {
      value: 'circle',
      icon: 'circle',
      label: this.i18n.translate('editor.art.tools.circle'),
      key: 'C',
    },
    {
      value: 'select',
      icon: 'marquee',
      label: this.i18n.translate('editor.art.tools.select'),
      key: 'S',
    },
    {
      value: 'eyedropper',
      icon: 'drop',
      label: this.i18n.translate('editor.art.tools.eyedropper'),
      key: 'I',
    },
    { value: 'move', icon: 'move', label: this.i18n.translate('editor.art.tools.move'), key: 'M' },
  ]);
  protected readonly tools = computed(() =>
    this.toolList().map((item) => ({
      ...item,
      disabled: !this.mode.canWrite() && !ART_LOOKING_TOOLS.includes(item.value),
    })),
  );

  constructor() {
    // However the keyboard mode ends (the switch, a press of the pointer), the palette goes with it:
    // it lives in the mode's overlay, which may be gone before its focus can say so.
    effect(() => {
      if (!this.keyboard()) {
        this.picking.set(false);
      }
    });
    // One painter, pointed at whichever sheet the tabs chose: it is the source every view here
    // draws from, so switching it is what makes the canvas, the map and the preview follow.
    effect(() => {
      const id = this.art.sheetId();
      this.sheetsVersion();
      untracked(() => {
        this.painter.sheetId.set(id);
        this.painter.follow();
        this.viewPainter.sheetId.set(id);
        this.viewPainter.follow();
      });
    });
    // A change stepped to is shown where it is.
    effect(() => {
      const change = this.diff.current();
      const canvas = this.canvas();
      untracked(() => {
        if (change?.type === 'palette') {
          this.art.setColour(change.index);
        } else if (change?.editor === 'art') {
          this.art.setSheet(change.container.slice('art:'.length));
          if (change.type === 'sheet-cell' || change.type === 'sheet-flags') {
            this.pickCell(change);
            canvas?.scrollToCell(change.col, change.row);
          }
        }
      });
    });
    // The store clamps the region against the sheet, so it has to be told when the sheet changes.
    effect(() => {
      const sheet = this.sheet();
      untracked(() => {
        if (!sheet) {
          return;
        }
        if (sheet.id !== this.art.sheetId()) {
          this.art.setSheet(sheet.id);
        }
        this.art.setSheetSize(sheet.cols, sheet.rows);
      });
    });
    const unsubFlags = this.session.game.onFlagsChange(() => {
      this.flagsVersion.update((version) => version + 1);
    });
    inject(DestroyRef).onDestroy(() => {
      this.diff.lens.set('diff');
      unsubFlags();
      this.painter.destroy();
      this.viewPainter.destroy();
      this.presence.setCursor(null);
    });
    effect(() => {
      this.shownPainter().version();
      this.art.region();
      this.preview();
      untracked(() => {
        this.drawPreview();
      });
    });
  }

  protected pad2(value: number): string {
    return String(value).padStart(2, '0');
  }
  protected pad3(value: number): string {
    return String(value).padStart(3, '0');
  }

  protected setZoomAt(position: number): void {
    this.canvas()?.setZoom(ZOOM_SCALE.zoomAt(position));
  }

  protected setTool(tool: ArtTool | undefined): void {
    if (tool && (this.mode.canWrite() || ART_LOOKING_TOOLS.includes(tool))) {
      this.art.setTool(tool);
    }
  }

  protected onHover(point: Pt | null): void {
    if (!point) {
      this.hover.set(null);
      this.presence.setCursor(null);
      return;
    }
    const col = this.sheet()?.getPixel(point.x, point.y) ?? 0;
    this.hover.set({ x: point.x, y: point.y, col });
    if (this.keyboard()) {
      this.spoken.set(
        this.i18n.translate('editor.keyboard.artAt', {
          x: point.x,
          y: point.y,
          col: this.pad2(col),
        }),
      );
    }
  }

  /**
   * The palette's keys stay its own: a letter there must not change the canvas's tool behind it. A
   * shortcut with a modifier goes on up, as it does from the canvas: undo, the command palette.
   */
  protected onPickerKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    event.stopPropagation();
    if (event.key !== 'Enter' && event.key !== 'Escape') {
      return;
    }
    // The arrows already chose: Enter only closes, Escape puts back the colour from before.
    event.preventDefault();
    if (event.key === 'Escape') {
      this.art.setColour(this.pickedFrom);
    }
    this.picking.set(false);
    this.canvas()?.enterKeyboard();
  }

  /** Gone any other way than Enter or Escape, the focus takes the palette and the mode with it. */
  protected onPickerFocusOut(event: FocusEvent): void {
    const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (!this.picking() || this.picker()?.nativeElement.contains(to)) {
      return;
    }
    this.picking.set(false);
    this.keyboard.set(false);
  }

  /** Escape left the canvas's keyboard mode: back to the control the mode is turned on with. */
  protected onKeyboardLeft(): void {
    this.keyboardToggle()?.nativeElement.querySelector('button')?.focus();
  }

  /** Presence follows the pointer, not the cell it is over — see `pointer` on the canvas. */
  protected onPointer(pointer: { x: number; y: number } | null): void {
    // Rounded to a hundredth of a cell: finer than a screen pixel at any zoom the editor
    // offers, and coarse enough that the service's dedupe still collapses a still pointer.
    this.presence.setCursor(
      pointer
        ? { tab: 'art', x: Math.round(pointer.x * 100) / 100, y: Math.round(pointer.y * 100) / 100 }
        : null,
    );
  }

  /** Flags apply to every cell of the region so a multi-cell sprite stays consistent. */
  protected setFlags(value: number): void {
    const sheet = this.sheet();
    if (!sheet) {
      return;
    }
    const region = this.art.region();
    this.session.game.transact(() => {
      for (let j = 0; j < region.h; j++) {
        for (let i = 0; i < region.w; i++) {
          sheet.setFlag(sheet.base + (region.y + j) * sheet.cols + region.x + i, value);
        }
      }
    });
  }

  protected applyPalette(colours: readonly string[]): void {
    this.session.game.setPalette(colours);
  }

  /**
   * Resizing a sheet is not only a size: the picture stays where it is and the grid of numbers
   * re-flows over it, so a sprite number comes to mean a different cell — and so does every number
   * on every sheet after this one. Everything that wrote one by hand is brought along, and the
   * dialog says how much that is while the size is being chosen.
   */
  protected openSheetSize(): void {
    const sheet = this.sheet();
    if (!sheet) {
      return;
    }
    const title = this.i18n.translate('editor.art.sheetSize');
    this.dialogs
      .open<SizeDialog, SizeDialogData, SizeDialogResult | undefined>(SizeDialog, {
        ariaLabel: title,
        data: {
          title,
          note: this.i18n.translate('editor.art.renumberMessage'),
          confirmLabel: this.i18n.translate('editor.art.renumberConfirm'),
          width: sheet.width,
          height: sheet.height,
          min: SIZE_STEP,
          max: MAX_SHEET_SIZE,
          step: SIZE_STEP,
          consequences: (width, height) =>
            this.renumberLines(this.session.game.previewResize(sheet.id, width, height)),
        },
      })
      .closed.subscribe((size) => {
        if (size) {
          this.applySheetSize(size.width, size.height);
        }
      });
  }

  private renumberLines(cost: ResizePreview): SizeCost {
    const lines: string[] = [];
    if (cost.tiles > 0) {
      lines.push(this.i18n.translate('editor.art.renumberTiles', { n: cost.tiles }));
    }
    if (cost.calls > 0) {
      lines.push(this.i18n.translate('editor.art.renumberCalls', { n: cost.calls }));
    }
    if (cost.unsure > 0) {
      lines.push(this.i18n.translate('editor.art.renumberUnsure', { n: cost.unsure }));
    }

    return {
      lines,
      loss:
        cost.lost > 0 ? this.i18n.translate('editor.art.shrinkMessage', { n: cost.lost }) : null,
    };
  }

  private applySheetSize(width: number, height: number): void {
    const sheet = this.sheet();
    if (!sheet) {
      return;
    }
    this.session.game.resizeSheet(sheet.id, width, height);
  }

  protected onKey(event: KeyboardEvent): void {
    if ((event.target as HTMLElement | null)?.tagName === 'INPUT') {
      return;
    }
    if (this.undo.onKey(event)) {
      return;
    }
    const mod = event.ctrlKey || event.metaKey;
    if (this.keyboard() && !mod && !event.altKey && event.key.toLowerCase() === 'k') {
      this.prefs.setKeyHelp(!this.prefs.keyHelp());
      return;
    }
    if (this.keyboard() && !mod && !event.altKey && event.key.toLowerCase() === 't') {
      event.preventDefault();
      this.pickedFrom = this.art.colour();
      // Open, and so holding the canvas's keyboard mode, before the focus leaves the canvas.
      this.picking.set(true);
      afterNextRender(
        () => {
          this.picker()?.nativeElement.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
        },
        { injector: this.injector },
      );
      return;
    }
    if (event.key === 'Escape' && this.canvas()?.discardFloating() === true) {
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter') {
      this.canvas()?.settleFloating();
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      this.canvas()?.clearSelection();
      return;
    }
    if (mod && this.transfer(event.key.toLowerCase())) {
      event.preventDefault();
      return;
    }
    // Capitals, so the flips are one rule in both tabs: a bare `v` is MOVE on the map.
    const op = (
      { H: 'flipH', V: 'flipV', ']': 'rotateCw', '[': 'rotateCcw' } as Record<string, Transform>
    )[event.key];
    if (op && !mod && this.tool() === 'select' && this.art.selection()) {
      event.preventDefault();
      this.canvas()?.transformSelection(op);
      return;
    }
    const tool = (
      {
        p: 'pen',
        f: 'fill',
        l: 'line',
        r: 'rect',
        c: 'circle',
        s: 'select',
        i: 'eyedropper',
        m: 'move',
      } as Record<string, ArtTool>
    )[event.key.toLowerCase()];
    if (!mod) {
      this.setTool(tool);
    }
  }

  /**
   * Copy falls back to the region when nothing is selected; cut does not. Without the crop or the
   * lock that region is the whole sheet, and a keystroke that empties it has to have been aimed.
   */
  protected transfer(key: string): boolean {
    const canvas = this.canvas();
    // Looked at, a sheet is copied from and nothing else: a cut and a paste both write it.
    if (!canvas || (key !== 'c' && !this.mode.canWrite())) {
      return false;
    }
    return this.clipboard.transfer(key, {
      kind: 'pixels',
      copy: () => canvas.copySelection(),
      hasSelection: () => this.art.selection() !== null,
      clear: () => {
        canvas.clearSelection();
      },
      paste: (clip) => {
        canvas.pasteClip(clip);
      },
    });
  }

  private drawPreview(): void {
    const el = this.preview()?.nativeElement;
    const ctx = el?.getContext('2d');
    if (!el || !ctx) {
      return;
    }
    const region = this.regionPx();
    if (el.width !== region.w) {
      el.width = region.w;
    }
    if (el.height !== region.h) {
      el.height = region.h;
    }
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, region.w, region.h);
    ctx.drawImage(
      this.shownPainter().canvas,
      region.x,
      region.y,
      region.w,
      region.h,
      0,
      0,
      region.w,
      region.h,
    );
  }
}
