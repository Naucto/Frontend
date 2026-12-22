import { DIALOG_DATA } from '@angular/cdk/dialog';
import { DOCUMENT } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  DialogShellComponent,
  LogoComponent,
  NumberFieldComponent,
  ToggleComponent,
} from '@naucto/ui';

import { PlayMarkComponent } from '../../../shared/game-screen/play-mark.component';
import { CopyButtonComponent } from './copy-button.component';
import { embedCode, embedHeight } from './embed-code';

export interface EmbedGameDialogData {
  id: string;
  name: string;
  coverUrl?: string | null;
}

/**
 * The code that shows a game on another site. The preview is the game's cover under what the frame
 * lays over it, never the game: a second one would run and be counted as played.
 */
@Component({
  selector: 'nc-embed-game',
  imports: [
    TranslocoDirective,
    CopyButtonComponent,
    DialogShellComponent,
    LogoComponent,
    NumberFieldComponent,
    PlayMarkComponent,
    ToggleComponent,
  ],
  templateUrl: './embed-game.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class EmbedGameDialogComponent {
  protected readonly game = inject<EmbedGameDialogData>(DIALOG_DATA);
  private readonly origin = inject(DOCUMENT).location.origin;

  protected readonly fullSize = signal(true);
  protected readonly width = signal(640);
  protected readonly height = computed(() => embedHeight(this.width()));
  protected readonly showTitle = signal(false);
  protected readonly autoplay = signal(false);
  protected readonly code = computed(() =>
    embedCode({
      src: `${this.origin}/embed/${this.game.id}`,
      name: this.game.name,
      width: this.fullSize() ? null : this.width(),
      showTitle: this.showTitle(),
      autoplay: this.autoplay(),
    }),
  );
}
