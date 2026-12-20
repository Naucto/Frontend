import type { ElementRef } from '@angular/core';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  output,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { FIRST_MAP_ID, type Game, type GameMap, SPRITE_SIZE } from '@naucto/engine';

import { ThemeService } from '../../../core/theme/theme.service';
import { collectionsSignal } from '../../../shared/pixel/collections.signal';
import { geometrySignal } from '../../../shared/pixel/geometry.signal';
import { type TileViewport } from '../../../shared/pixel/map-canvas.component';
import { cssVar, type Pt } from '../../../shared/pixel/pixel-tools';
import { type SheetAtlas } from '../../../shared/pixel/sheet-atlas';

const SCALE = 3;

/** WHOLE MAP: every tile as a small block, plus the frame of what the canvas shows; press or drag to move it. */
@Component({
  selector: 'nc-minimap',
  templateUrl: './minimap.component.html',
  host: { class: 'block flat-sm bevel-fill-inset' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MinimapComponent {
  readonly game = input.required<Game>();
  /** Which of the game's maps is shown, as the canvas beside it. */
  readonly mapId = input(FIRST_MAP_ID);
  /** Every sheet's pixels, because a map's tiles may come from any of them. */
  readonly atlas = input.required<SheetAtlas>();
  readonly viewport = input<TileViewport | null>(null);
  readonly label = input('Whole map');
  readonly jump = output<Pt>();
  private readonly geometry = geometrySignal(this.game);
  private readonly collections = collectionsSignal(this.game);
  private readonly gameMap = computed(() => {
    this.collections();
    this.geometry();
    const maps = this.game().maps;

    return maps.find((map) => map.id === this.mapId()) ?? maps[0];
  });
  protected readonly width = computed(() => (this.gameMap()?.width ?? 0) * SCALE);
  protected readonly height = computed(() => (this.gameMap()?.height ?? 0) * SCALE);
  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly theme = inject(ThemeService);
  /**
   * The map at minimap scale, kept off screen and patched a tile at a time.
   *
   * Showing it is then one copy, so the viewport rectangle can follow every scroll of the canvas
   * beside it without a tile being drawn again.
   */
  private readonly picture = document.createElement('canvas');
  /** Cells to patch on the next frame, or null when the whole picture is to be painted. */
  private dirty: Set<number> | null = null;
  protected readonly dragging = signal(false);
  private raf = 0;

  constructor() {
    effect((onCleanup) => {
      const unsub = this.game().onTilesChange((changes) => {
        const map = this.gameMap();
        if (!map) {
          return;
        }
        let any = false;
        for (const change of changes) {
          if (change.map !== map.id) {
            continue;
          }
          this.dirty?.add(change.y * map.width + change.x);
          any = true;
        }
        if (any) {
          this.requestDraw();
        }
      });
      onCleanup(unsub);
    });
    inject(DestroyRef).onDestroy(() => {
      cancelAnimationFrame(this.raf);
    });
    effect(() => {
      this.atlas().version();
      this.gameMap();
      // Colours are read from CSS custom properties at paint time; repaint when the theme flips.
      this.theme.effective();
      untracked(() => {
        this.dirty = null;
        this.requestDraw();
      });
    });
    effect(() => {
      this.viewport();
      untracked(() => {
        this.requestDraw();
      });
    });
  }

  protected onDown(event: PointerEvent): void {
    if (event.button !== 0 && event.button !== 1) {
      return;
    }
    // The middle button is the pan gesture everywhere else on this screen, so it works here too.
    event.preventDefault();
    this.canvas().nativeElement.setPointerCapture(event.pointerId);
    this.dragging.set(true);
    this.aim(event);
  }

  protected onMove(event: PointerEvent): void {
    if (this.dragging()) {
      this.aim(event);
    }
  }

  protected onUp(event: PointerEvent): void {
    if (!this.dragging()) {
      return;
    }
    this.dragging.set(false);
    const el = this.canvas().nativeElement;
    if (el.hasPointerCapture(event.pointerId)) {
      el.releasePointerCapture(event.pointerId);
    }
  }

  /**
   * The tile under the pointer, and how far into it; each axis takes its own factor, because the
   * element is stretched to the panel's width while its height stays as drawn.
   */
  private aim(event: PointerEvent): void {
    const rect = this.canvas().nativeElement.getBoundingClientRect();
    this.jump.emit({
      x: ((event.clientX - rect.left) * this.width()) / rect.width / SCALE,
      y: ((event.clientY - rect.top) * this.height()) / rect.height / SCALE,
    });
  }

  private requestDraw(): void {
    cancelAnimationFrame(this.raf);
    this.raf = requestAnimationFrame(() => {
      const cells = this.dirty;
      this.dirty = new Set();
      if (cells) {
        this.patch(cells);
      } else {
        this.paint();
      }
      this.draw();
    });
  }

  /** One cell of the picture. Its floor first: a cell whose tile went is blank again. */
  private paintTile(
    ctx: CanvasRenderingContext2D,
    atlas: SheetAtlas,
    inset: string,
    map: GameMap,
    x: number,
    y: number,
  ): void {
    ctx.fillStyle = inset;
    ctx.fillRect(x * SCALE, y * SCALE, SCALE, SCALE);
    const spr = map.tiles[y * map.width + x] ?? 0;
    if (!spr) {
      return;
    }
    const source = atlas.sourceOf(spr);
    if (!source) {
      return;
    }
    ctx.drawImage(
      source.canvas,
      source.x,
      source.y,
      SPRITE_SIZE,
      SPRITE_SIZE,
      x * SCALE,
      y * SCALE,
      SCALE,
      SCALE,
    );
  }

  /** The whole picture, at the map's size. */
  private paint(): void {
    const map = this.gameMap();
    if (this.picture.width !== this.width()) {
      this.picture.width = this.width();
    }
    if (this.picture.height !== this.height()) {
      this.picture.height = this.height();
    }
    const ctx = this.picture.getContext('2d');
    if (!ctx || !map) {
      return;
    }
    ctx.imageSmoothingEnabled = false;
    const atlas = this.atlas();
    const inset = cssVar(this.canvas().nativeElement, '--nc-inset');
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        this.paintTile(ctx, atlas, inset, map, x, y);
      }
    }
  }

  /** The cells changed since the last frame, and only those. */
  private patch(cells: Set<number>): void {
    const map = this.gameMap();
    const ctx = this.picture.getContext('2d');
    if (!ctx || !map) {
      return;
    }
    ctx.imageSmoothingEnabled = false;
    const atlas = this.atlas();
    const inset = cssVar(this.canvas().nativeElement, '--nc-inset');
    for (const i of cells) {
      const x = i % map.width;
      const y = (i - x) / map.width;
      if (y < map.height) {
        this.paintTile(ctx, atlas, inset, map, x, y);
      }
    }
  }

  /** The picture, then the viewport over it. */
  private draw(): void {
    const el = this.canvas().nativeElement;
    const ctx = el.getContext('2d');
    if (!ctx) {
      return;
    }
    ctx.imageSmoothingEnabled = false;
    // An empty picture cannot be a source, and there is nothing to show in its place.
    if (!this.picture.width || !this.picture.height) {
      return;
    }
    ctx.drawImage(this.picture, 0, 0);
    const tileViewport = this.viewport();
    const map = this.gameMap();
    if (tileViewport && map) {
      ctx.strokeStyle = cssVar(el, '--nc-gold');
      ctx.strokeRect(
        tileViewport.x * SCALE + 0.5,
        tileViewport.y * SCALE + 0.5,
        Math.min(tileViewport.w, map.width) * SCALE - 1,
        Math.min(tileViewport.h, map.height) * SCALE - 1,
      );
    }
  }
}
