import { NgTemplateOutlet } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { ButtonDirective, DialogService, ErrorStateComponent } from '@naucto/ui';

import { readJson, STORAGE_KEYS, writeJson } from '../../core/storage/local-storage';
import { EditorModeService } from '../editing/editor-mode.service';
import { type WebglMissingData, WebglMissingDialog } from './webgl-missing.dialog';

/**
 * What stands over the picture of a game this browser cannot draw: the whole text where the picture
 * has the room, or a title and a way to the text where it does not. A screen framed by another site
 * (`gamePage`) keeps the text for a picture wider than 480px.
 */
@Component({
  selector: 'nc-webgl-missing',
  imports: [NgTemplateOutlet, TranslocoDirective, ButtonDirective, ErrorStateComponent],
  templateUrl: './webgl-missing.component.html',
  host: { class: 'absolute inset-0 block bg-panel @container-[size]' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebglMissingComponent {
  readonly level = input.required<2 | 3>();
  /** The transport lies over the foot of the picture, which the text leaves to it. */
  readonly overlay = input.required<boolean>();
  /** The screen is the editor's own. */
  readonly editor = input.required<boolean>();
  /** Open the dialog without being asked, the first time in this visit. */
  readonly announce = input.required<boolean>();
  /** Where the text is read when this screen has no room for a dialog either. */
  readonly gamePage = input.required<string | null>();
  /**
   * The whole text shows from a height its lines take, and the short one below it, so the two
   * classes hold the same heights. Measure again when `game.webgl.title` or `body` changes.
   */
  protected readonly wholeClass = computed(() => {
    if (this.gamePage()) {
      return 'pb-4 [@container(width>480px)]:flex';
    }
    return this.overlay()
      ? 'pb-4 [@container(min-height:220px)]:flex'
      : '[@container(min-height:165px)]:flex';
  });
  protected readonly shortClass = computed(() =>
    this.overlay()
      ? 'pb-4 [@container(min-height:220px)]:hidden'
      : '[@container(min-height:165px)]:hidden',
  );
  private readonly dialogs = inject(DialogService);
  private readonly transloco = inject(TranslocoService);
  private readonly mode = inject(EditorModeService, { optional: true });

  constructor() {
    afterNextRender(() => {
      // A visit lasts as long as its tab, which is what sessionStorage keeps.
      if (this.announce() && !readJson(STORAGE_KEYS.webglAnnounced, false, sessionStorage)) {
        writeJson(STORAGE_KEYS.webglAnnounced, true, sessionStorage);
        this.explain();
      }
    });
  }

  protected explain(): void {
    this.dialogs.open<WebglMissingDialog, WebglMissingData>(WebglMissingDialog, {
      data: { editing: this.editor() && this.mode?.canWrite() !== false },
      width: '520px',
      ariaLabel: this.transloco.translate('game.webgl.title'),
    });
  }
}
