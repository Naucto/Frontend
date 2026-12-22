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
  /** The page is read, and the game an aside in it: the text waits behind Help at any size. */
  readonly brief = input.required<boolean>();
  /**
   * Which of the three shows, by the room of the picture: the title and the text, the title and
   * Help, or a shorter title and Help. An empty one is never drawn, and one shows where the other
   * stops. The heights are what the lines take: measure again when `game.webgl` changes.
   */
  protected readonly shown = computed(() => {
    if (this.brief()) {
      return {
        whole: '',
        titled: '[@container(min-height:140px)]:flex',
        short: '[@container(min-height:140px)]:hidden',
      };
    }
    if (this.gamePage()) {
      return {
        whole: 'pb-4 [@container(width>480px)]:flex',
        titled: 'pb-4 [@container(min-height:220px)_and_(width<=480px)]:flex',
        short: 'pb-4 [@container(min-height:220px)]:hidden',
      };
    }
    return this.overlay()
      ? {
          whole: 'pb-4 [@container(min-height:220px)]:flex',
          titled: '',
          short: 'pb-4 [@container(min-height:220px)]:hidden',
        }
      : {
          whole: '[@container(min-height:165px)]:flex',
          titled: '',
          short: '[@container(min-height:165px)]:hidden',
        };
  });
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
