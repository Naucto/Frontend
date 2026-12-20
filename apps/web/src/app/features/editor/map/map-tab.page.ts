import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  Injector,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { FIRST_MAP_ID, MAX_MAP_SIZE, SPRITE_SIZE } from '@naucto/engine';
import { type Transform } from '@naucto/engine';
import { type GridSizeChange } from '@naucto/engine';
import {
  ButtonDirective,
  ChangeChipComponent,
  type ChangeKind,
  DialogService,
  IconComponent,
  KeycapComponent,
  LooksOnlyDirective,
  MarkComponent,
  PanelColumnComponent,
  SectionComponent,
  SliderComponent,
  type TabItem,
  TabPanelDirective,
  TabsComponent,
  ToggleButtonComponent,
  ToolGroupComponent,
  type ToolItem,
  TooltipDirective,
} from '@naucto/ui';

import { EditorPrefsStore } from '../../../core/prefs/editor-prefs.store';
import { CanvasKeysComponent } from '../../../shared/editing/canvas-keys.component';
import { EditorModeService } from '../../../shared/editing/editor-mode.service';
import { collectionsSignal } from '../../../shared/pixel/collections.signal';
import { geometrySignal } from '../../../shared/pixel/geometry.signal';
import {
  MAP_LOOKING_TOOLS,
  MapCanvasComponent,
  type MapTool,
  type TileRect,
  type TileViewport,
} from '../../../shared/pixel/map-canvas.component';
import { type Pt } from '../../../shared/pixel/pixel-tools';
import { SheetAtlas } from '../../../shared/pixel/sheet-atlas';
import { SheetPainter } from '../../../shared/pixel/sheet-painter';
import { SheetViewComponent } from '../../../shared/pixel/sheet-view.component';
import { TransformBarComponent } from '../../../shared/pixel/transform-bar.component';
import { injectCollectionActions } from '../collection-actions';
import { DiffStore } from '../diff/diff.store';
import { DiffChangeComponent } from '../diff/diff-change.component';
import { DiffValueComponent } from '../diff/diff-value.component';
import { fieldsOf } from '../diff/grid-fields';
import { MapDiffLayerComponent } from '../diff/map-diff-layer.component';
import { SizeMarkComponent } from '../diff/size-mark.component';
import { WholeMarkComponent } from '../diff/whole-mark.component';
import { logZoomScale } from '../log-zoom-scale';
import { SizeDialog, type SizeDialogData, type SizeDialogResult } from '../size.dialog';
import { ClipboardStore } from '../state/clipboard.store';
import { PANEL_WIDTH } from '../state/editor-ui.store';
import { injectUndo } from '../state/undo-scope';
import { SessionPresenceService } from '../work-session/session-presence.service';
import { WorkSessionService } from '../work-session/work-session.service';
import { MAP_MAX_ZOOM, MAP_MIN_ZOOM, MapStore } from './map.store';
import { MinimapComponent } from './minimap.component';

const ZOOM_SCALE = logZoomScale(MAP_MIN_ZOOM, MAP_MAX_ZOOM);

/** MAP tab: the tile map on the left, tile picker / brush / minimap panel on the right. */
@Component({
  selector: 'nc-map-tab-page',
  imports: [
    KeycapComponent,
    TranslocoDirective,
    ButtonDirective,
    IconComponent,
    LooksOnlyDirective,
    CanvasKeysComponent,
    MarkComponent,
    SliderComponent,
    PanelColumnComponent,
    SectionComponent,
    TabPanelDirective,
    TabsComponent,
    ToggleButtonComponent,
    ToolGroupComponent,
    TooltipDirective,
    SheetViewComponent,
    MapCanvasComponent,
    TransformBarComponent,
    MinimapComponent,
    ChangeChipComponent,
    DiffChangeComponent,
    DiffValueComponent,
    SizeMarkComponent,
    WholeMarkComponent,
    MapDiffLayerComponent,
  ],
  templateUrl: './map-tab.page.html',
  host: { class: 'block h-full', '(keydown)': 'onKey($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class MapTabPage {
  protected readonly PANEL_WIDTH = PANEL_WIDTH;
  protected readonly session = inject(WorkSessionService);
  protected readonly mode = inject(EditorModeService);
  protected readonly presence = inject(SessionPresenceService);
  protected readonly map = inject(MapStore);
  protected readonly diff = inject(DiffStore);
  private readonly clipboard = inject(ClipboardStore);
  private readonly i18n = inject(TranslocoService);
  private readonly dialogs = inject(DialogService);
  protected readonly painter = new SheetPainter(this.session.game);
  /**
   * Every sheet's pixels, for the canvas and the minimap.
   *
   * The painter above holds one sheet, which is what the picker shows. A map draws tiles from all
   * of them at once, so it cannot be served by the same buffer.
   */
  protected readonly atlas = new SheetAtlas(this.session.game);
  /** The same, drawn from what diff mode shows: a new tile is drawn from its new sprite. */
  private readonly viewPainter = new SheetPainter(this.diff.viewGame);
  private readonly viewAtlas = new SheetAtlas(this.diff.viewGame);
  protected readonly shownPainter = computed(() =>
    this.diff.shown() === this.diff.viewGame ? this.viewPainter : this.painter,
  );
  protected readonly shownAtlas = computed(() =>
    this.diff.shown() === this.diff.viewGame ? this.viewAtlas : this.atlas,
  );
  /** The collection map: every map keeps its tiles nested under its entry, and adding, naming or
   * dropping a map is an edit worth taking back too. */
  protected readonly undo = injectUndo([this.session.game.mapsMap, this.session.game.meta]);
  protected readonly maps = injectCollectionActions({
    list: () => this.session.game.maps,
    add: () => {
      this.session.game.addMap('', this.mapW(), this.mapH());
    },
    remove: (id) => {
      this.session.game.removeMap(id);
    },
    describe: (id, name, colour) => {
      this.session.game.describeMap(id, name, colour);
    },
    selected: () => this.map.mapId(),
    select: (id) => {
      this.map.setMap(id);
    },
    fallbackId: FIRST_MAP_ID,
    palette: () => this.session.game.palette,
    keys: {
      dialog: 'editor.map.mapDialog',
      deleteTitle: 'editor.map.deleteMapTitle',
      deleteMessage: 'editor.map.deleteMapMessage',
      deleteConfirm: 'editor.map.deleteMap',
    },
  });
  private readonly geometry = geometrySignal(signal(this.session.game));
  /** Ticked when a sheet or a map is added, dropped or renamed — neither is a signal. */
  private readonly collectionsVersion = collectionsSignal(signal(this.session.game));
  /** The map in hand, or the first when the one chosen is gone. */
  private readonly gameMap = computed(() => {
    this.collectionsVersion();
    this.geometry();
    this.diff.decisions();
    const maps = this.diff.shown().maps;

    return maps.find((candidate) => candidate.id === this.map.mapId()) ?? maps[0];
  });
  /** The map being drawn on, by name where it has one and by number where it has not — a map is
   * born nameless. */
  protected readonly mapTitle = computed(() => {
    this.collectionsVersion();
    const maps = this.session.game.maps;
    const at = maps.findIndex((candidate) => candidate.id === this.map.mapId());
    const found = maps[at] ?? maps[0];
    // An unnamed map holds the empty string, which `??` alone would hand back as a name.
    const name = found?.name ?? '';
    const called = name === '' ? `#${String((at === -1 ? 0 : at) + 1)}` : name;

    return this.i18n.translate('editor.map.mapTitle', { name: called });
  });

  /** Every sheet, as the picker offers them. Numbered and coloured like the strip in ART. */
  protected readonly sheetTabs = computed<TabItem<string>[]>(() => {
    this.collectionsVersion();
    return this.session.game.sheets.map((sh, i) => ({
      value: sh.id,
      label: sh.name,
      index: i + 1,
      colour: sh.colour === null ? undefined : this.session.game.palette[sh.colour],
    }));
  });

  /** The sheet the brush is picked from, or the first where the chosen one is gone. */
  protected readonly sheet = computed(() => {
    this.collectionsVersion();
    const sheets = this.session.game.sheets;

    return sheets.find((sh) => sh.id === this.map.sheetId()) ?? sheets[0];
  });

  protected readonly mapTabs = computed<TabItem<string>[]>(() => {
    this.geometry();
    this.collectionsVersion();
    const game = this.diff.shown();
    const changes = this.diff.itemsOf('map');
    // A map waiting to be removed is still drawn; one whose removal is kept is struck.
    const kindOf = (id: string): ChangeKind | undefined => {
      const own = changes.filter((change) => change.container === `map:${id}`);
      return own.find((change) => change.type === 'map')?.kind ?? (own.length ? 'EDIT' : undefined);
    };
    return game.maps.map((entry, i) => ({
      value: entry.id,
      label: entry.name,
      index: i + 1,
      colour: entry.colour === null ? undefined : game.palette[entry.colour],
      change: kindOf(entry.id),
    }));
  });

  private readonly ownChanges = computed(() =>
    this.diff.itemsOf('map').filter((change) => change.container === `map:${this.map.mapId()}`),
  );
  /** The map in hand, where it is added or removed whole. */
  protected readonly whole = computed(() => this.diff.gridWhole(`map:${this.map.mapId()}`));
  /** Its changes, where it is on both sides: they are decided together in the panel. */
  protected readonly entryChanges = computed(() => (this.whole() ? [] : this.ownChanges()));
  protected readonly wholeKind = computed(() => {
    const whole = this.whole();
    return whole && this.diff.isOpen(whole) ? whole.kind : null;
  });
  protected readonly sizeChange = computed(() =>
    this.ownChanges().find(
      (change): change is GridSizeChange => change.type === 'map-size' && this.diff.isOpen(change),
    ),
  );
  /** The size and the name of the map in hand, where they change. */
  protected readonly mapFields = computed(() => fieldsOf(this.ownChanges()));
  /** The areas still to decide, as shares of the whole map. */
  protected readonly areaBoxes = computed(() =>
    this.ownChanges().flatMap((change) =>
      change.type === 'map-area' && this.diff.isOpen(change)
        ? [
            {
              key: change.key,
              left: (change.bounds.x / this.mapW()) * 100,
              top: (change.bounds.y / this.mapH()) * 100,
              width: (change.bounds.w / this.mapW()) * 100,
              height: (change.bounds.h / this.mapH()) * 100,
            },
          ]
        : [],
    ),
  );
  protected readonly legend = [
    { key: 'editor.diff.tile.added', mark: 'shadow-[inset_0_0_0_2px_var(--nc-jade)]' },
    { key: 'editor.diff.tile.changed', mark: 'shadow-[inset_0_0_0_2px_var(--nc-orange)]' },
    {
      key: 'editor.diff.tile.removed',
      mark: 'bg-hot/35 shadow-[inset_0_0_0_2px_var(--nc-hot)]',
    },
  ];
  protected readonly mapW = computed(() => this.gameMap()?.width ?? 0);
  protected readonly mapH = computed(() => this.gameMap()?.height ?? 0);
  protected readonly zoomAt = computed(() => ZOOM_SCALE.positionOf(this.map.zoom()));
  protected readonly zoomLabel = computed(() => {
    const zoom = this.map.zoom();
    return Number.isInteger(zoom) ? String(zoom) : zoom.toFixed(1);
  });
  protected readonly canvas = viewChild<MapCanvasComponent>('canvas');
  private readonly injector = inject(Injector);
  /** The tile picker T opens beside the keyboard cursor, so a tile is chosen without leaving the map. */
  protected readonly picking = signal(false);
  private readonly picker = viewChild<ElementRef<HTMLElement>>('picker');
  /** The brush the picker opened on, which Escape puts back. */
  private pickedFrom: TileRect | null = null;
  private readonly keyboardToggle = viewChild<unknown, ElementRef<HTMLElement>>('keyboardToggle', {
    read: ElementRef,
  });
  /** The map is driven from the keyboard: its cursor, its panel of keys, its words read out. */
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
  private readonly prefs = inject(EditorPrefsStore);
  protected readonly viewport = signal<TileViewport | null>(null);
  protected readonly hover = signal<{ x: number; y: number; spr: number; bits: string } | null>(
    null,
  );
  /** Both want a selection to work on, there being no region here to fall back to. */
  protected readonly canCopy = computed(() => this.canvas()?.selection() != null);
  protected readonly canPaste = computed(() => this.clipboard.take('tiles') !== null);
  /** The tool in hand. Where the map is only looked at, one that lays tiles gives way to SELECT. */
  protected readonly tool = computed<MapTool>(() =>
    this.mode.canWrite() || MAP_LOOKING_TOOLS.includes(this.map.tool())
      ? this.map.tool()
      : 'select',
  );
  private readonly toolList = computed<ToolItem<MapTool>[]>(() => [
    {
      value: 'stamp',
      icon: 'grid',
      label: this.i18n.translate('editor.map.tools.stamp'),
      key: 'S',
    },
    {
      value: 'fill',
      icon: 'paint-bucket',
      label: this.i18n.translate('editor.map.tools.fill'),
      key: 'F',
    },
    {
      value: 'select',
      icon: 'marquee',
      label: this.i18n.translate('editor.map.tools.select'),
      key: 'M',
    },
    {
      value: 'erase',
      icon: 'close',
      label: this.i18n.translate('editor.map.tools.erase'),
      key: 'E',
    },
    { value: 'move', icon: 'move', label: this.i18n.translate('editor.map.tools.move'), key: 'V' },
  ]);
  protected readonly tools = computed(() =>
    this.toolList().map((item) => ({
      ...item,
      disabled: !this.mode.canWrite() && !MAP_LOOKING_TOOLS.includes(item.value),
    })),
  );

  constructor() {
    // However the keyboard mode ends (the switch, a press of the pointer), the picker goes with it:
    // it lives in the mode's overlay, which may be gone before its focus can say so.
    effect(() => {
      if (!this.keyboard()) {
        this.picking.set(false);
      }
    });
    // The brush is bounded by the sheet it is picked from, and the picker draws that sheet: both
    // follow the choice rather than the document's own shape, which is only ever the first sheet's.
    effect(() => {
      const sheet = this.sheet();
      if (!sheet) {
        return;
      }
      untracked(() => {
        this.map.setSheetSize(sheet.width / SPRITE_SIZE, sheet.height / SPRITE_SIZE);
        this.painter.sheetId.set(sheet.id);
        this.painter.follow();
        this.viewPainter.sheetId.set(sheet.id);
        this.viewPainter.follow();
      });
    });
    // A change stepped to is shown where it is.
    effect(() => {
      const change = this.diff.current();
      const canvas = this.canvas();
      untracked(() => {
        if (change?.editor !== 'map') {
          return;
        }
        this.map.setMap(change.container.slice('map:'.length));
        if (change.type === 'map-area') {
          const { x, y, w, h } = change.bounds;
          canvas?.scrollToTile(x + w / 2, y + h / 2);
        }
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.painter.destroy();
      this.atlas.destroy();
      this.viewPainter.destroy();
      this.viewAtlas.destroy();
      this.diff.lens.set('diff');
      this.presence.setCursor(null);
    });
  }

  protected pad3(value: number): string {
    return String(value).padStart(3, '0');
  }

  protected setZoomAt(at: number): void {
    this.map.setZoom(ZOOM_SCALE.zoomAt(at));
  }

  protected chooseSheet(id: string | undefined): void {
    if (id !== undefined) {
      this.map.setSheet(id);
    }
  }

  protected setTool(tool: MapTool | undefined): void {
    if (tool && (this.mode.canWrite() || MAP_LOOKING_TOOLS.includes(tool))) {
      this.map.setTool(tool);
    }
  }

  /** Presence follows the pointer, not the tile it is over — see `pointer` on the canvas. */
  protected onPointer(point: { x: number; y: number } | null): void {
    // Rounded to a hundredth of a cell: finer than a screen pixel at any zoom the editor
    // offers, and coarse enough that the service's dedupe still collapses a still pointer.
    this.presence.setCursor(
      point
        ? { tab: 'map', x: Math.round(point.x * 100) / 100, y: Math.round(point.y * 100) / 100 }
        : null,
    );
  }

  protected onHover(point: Pt | null): void {
    if (!point) {
      this.hover.set(null);
      this.presence.setCursor(null);
      return;
    }
    const game = this.session.game;
    const spr = this.gameMap()?.getTile(point.x, point.y) ?? 0;
    const flagMask = game.sheetOf(spr)?.getFlag(spr) ?? 0;
    const bits: number[] = [];
    for (let bit = 0; bit < 8; bit++) {
      if (flagMask & (1 << bit)) {
        bits.push(bit);
      }
    }
    this.hover.set({ x: point.x, y: point.y, spr, bits: bits.join(',') });
    if (this.keyboard()) {
      this.spoken.set(
        this.i18n.translate('editor.keyboard.mapAt', { x: point.x, y: point.y, spr }),
      );
    }
  }

  /**
   * The picker's keys stay its own: a letter there must not change the map's tool behind it. A
   * shortcut with a modifier goes on up, as it does from the map: undo, the command palette.
   */
  protected onPickerKey(event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    event.stopPropagation();
    if (event.key !== 'Enter' && event.key !== 'Escape') {
      return;
    }
    event.preventDefault();
    if (event.key === 'Escape' && this.pickedFrom) {
      this.map.setBrush(this.pickedFrom);
    }
    this.picking.set(false);
    this.canvas()?.enterKeyboard();
  }

  /** Gone any other way than Enter or Escape, the focus takes the picker and the mode with it. */
  protected onPickerFocusOut(event: FocusEvent): void {
    const to = event.relatedTarget instanceof Node ? event.relatedTarget : null;
    if (!this.picking() || this.picker()?.nativeElement.contains(to)) {
      return;
    }
    this.picking.set(false);
    this.keyboard.set(false);
  }

  /** Escape left the map's keyboard mode: back to the control the mode is turned on with. */
  protected onKeyboardLeft(): void {
    this.keyboardToggle()?.nativeElement.querySelector('button')?.focus();
  }

  /**
   * A map is a grid of positions, so resizing one renumbers nothing — it only decides how much of
   * the grid there is. What falls outside stays in the file and comes back if it grows again.
   */
  protected openMapSize(): void {
    const title = this.i18n.translate('editor.map.mapSize');
    this.dialogs
      .open<SizeDialog, SizeDialogData, SizeDialogResult | undefined>(SizeDialog, {
        ariaLabel: title,
        data: {
          title,
          note: this.i18n.translate('editor.map.sizeNote'),
          confirmLabel: this.i18n.translate('editor.map.shrinkConfirm'),
          width: this.mapW(),
          height: this.mapH(),
          min: 1,
          max: MAX_MAP_SIZE,
          step: 1,
          consequences: (width, height) => {
            const lost = this.tilesOutside(width, height);

            return {
              lines: [],
              loss: lost > 0 ? this.i18n.translate('editor.map.shrinkMessage', { n: lost }) : null,
            };
          },
        },
      })
      .closed.subscribe((size) => {
        const map = this.gameMap();
        if (size && map) {
          this.session.game.resizeMap(map.id, size.width, size.height);
        }
      });
  }

  private tilesOutside(width: number, height: number): number {
    const map = this.gameMap();
    if (!map) {
      return 0;
    }
    let count = 0;
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if ((x >= width || y >= height) && map.getTile(x, y) !== 0) {
          count++;
        }
      }
    }
    return count;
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
      this.pickedFrom = this.map.brush();
      // Open, and so holding the map's keyboard mode, before the focus leaves the map.
      this.picking.set(true);
      afterNextRender(() => this.picker()?.nativeElement.querySelector('svg')?.focus(), {
        injector: this.injector,
      });
      return;
    }
    if (event.key === 'Delete' || event.key === 'Backspace') {
      this.canvas()?.clearSelection();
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
    if (mod && this.transfer(event.key.toLowerCase())) {
      event.preventDefault();
      return;
    }
    // Capitals, so the flips are one rule in both tabs: a bare `v` is MOVE here.
    const op = (
      { H: 'flipH', V: 'flipV', ']': 'rotateCw', '[': 'rotateCcw' } as Record<string, Transform>
    )[event.key];
    if (op && !mod && this.tool() === 'select' && this.map.selection()) {
      event.preventDefault();
      this.canvas()?.transformSelection(op);
      return;
    }
    const tool = (
      { s: 'stamp', f: 'fill', m: 'select', e: 'erase', v: 'move' } as Record<string, MapTool>
    )[event.key.toLowerCase()];
    if (!mod) {
      this.setTool(tool);
    }
  }

  /** Copy and cut want a selection, there being no region in hand to fall back on. */
  protected transfer(key: string): boolean {
    const canvas = this.canvas();
    // Looked at, a map is copied from and nothing else: a cut and a paste both write it.
    if (!canvas || (key !== 'c' && !this.mode.canWrite())) {
      return false;
    }
    return this.clipboard.transfer(key, {
      kind: 'tiles',
      copy: () => canvas.copySelection(),
      hasSelection: () => canvas.selection() !== null,
      clear: () => {
        canvas.clearSelection();
      },
      paste: (clip) => {
        canvas.pasteClip(clip);
      },
    });
  }
}
