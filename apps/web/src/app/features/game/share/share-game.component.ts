import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  inject,
  input,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  ButtonDirective,
  DialogService,
  IconComponent,
  OptionDirective,
  PopoverDirective,
  PopoverPanelComponent,
  ReadoutComponent,
  TooltipDirective,
} from '@naucto/ui';

import { BrandLogoComponent } from '../../../shared/brand-logo/brand-logo.component';
import { CopyButtonComponent } from './copy-button.component';
import { EmbedGameDialogComponent, type EmbedGameDialogData } from './embed-game.dialog';
import { mailHref, SHARE_PLACES } from './share-places';

/** The light margin a reader needs around the code, in modules. */
const QUIET_ZONE = 4;
/** How large a module is drawn, in pixels. */
const MODULE = 4;

interface QrCode {
  /** Modules across, the margin included. */
  size: number;
  /** The dark modules, one unit each. */
  path: string;
}

/**
 * The game page's way to pass a published game on: its link, the apps that take one, a QR code and
 * the code of its frame. Nothing here writes, so it asks nobody to sign in, and every app is a
 * plain link: none is loaded or told anything before it is followed.
 */
@Component({
  selector: 'nc-share-game',
  imports: [
    TranslocoDirective,
    BrandLogoComponent,
    ButtonDirective,
    CopyButtonComponent,
    IconComponent,
    OptionDirective,
    PopoverDirective,
    PopoverPanelComponent,
    ReadoutComponent,
    TooltipDirective,
  ],
  templateUrl: './share-game.component.html',
  host: { class: 'grid' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ShareGameComponent {
  readonly game = input.required<EmbedGameDialogData>();
  private readonly dialogs = inject(DialogService);
  private readonly transloco = inject(TranslocoService);
  private readonly origin = inject(DOCUMENT).location.origin;
  private readonly popover = viewChild(PopoverDirective);

  protected readonly open = signal(false);
  private readonly embedding = signal(false);
  /** From the panel's opening to the closing of what it led to. */
  readonly sharing = computed(() => this.open() || this.embedding());

  protected readonly link = computed(() => `${this.origin}/play/${this.game().id}`);
  private readonly message = computed(() =>
    this.transloco.translate('game.share.message', { name: this.game().name }),
  );
  protected readonly places = computed(() =>
    SHARE_PLACES.map(({ name, logo, href }) => ({
      name,
      logo,
      href: href(this.link(), this.message()),
    })),
  );
  protected readonly mail = computed(() => mailHref(this.link(), this.message()));

  /** The QR code of the link while it stands in place of the apps. */
  protected readonly qr = linkedSignal<string, QrCode | null>({
    source: this.link,
    computation: () => null,
  });
  protected readonly module = MODULE;

  protected async showQr(): Promise<void> {
    const link = this.link();
    const { encode } = await import('uqr');
    const { size, data } = encode(link, { ecc: 'M', border: QUIET_ZONE });
    if (link !== this.link()) {
      return;
    }
    this.qr.set({
      size,
      path: data
        .flatMap((row, y) =>
          row.map((dark, x) => (dark ? `M${String(x)} ${String(y)}h1v1h-1z` : '')),
        )
        .join(''),
    });
  }

  protected embed(): void {
    this.embedding.set(true);
    // Closed before the dialog opens: closing gives the focus back to the button, which the dialog
    // then finds and returns it to in turn.
    this.popover()?.close();
    this.dialogs
      .open<EmbedGameDialogComponent, EmbedGameDialogData>(EmbedGameDialogComponent, {
        width: '720px',
        data: this.game(),
      })
      .closed.subscribe(() => {
        this.embedding.set(false);
      });
  }
}
