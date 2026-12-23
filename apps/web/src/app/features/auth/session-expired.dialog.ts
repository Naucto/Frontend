import { ChangeDetectionStrategy, Component, effect, inject, untracked } from '@angular/core';
import { Router } from '@angular/router';
import { TranslocoService } from '@jsverse/transloco';
import { ConfirmDialogComponent, DialogService } from '@naucto/ui';

import { AuthStore } from '../../core/auth/auth.store';
import { GoodStandingAction } from '../../shared/moderation/good-standing-action';

/**
 * Opens a blocking dialog whenever the session lapses or was ended from elsewhere; mounted once in
 * the root. The sign-in page is where it leads, except from the editor: going there would close the
 * game with what it could no longer save, so signing in is asked over it.
 */
@Component({
  selector: 'nc-session-expired-dialog',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SessionExpiredDialogComponent {
  private readonly auth = inject(AuthStore);
  private readonly dialogs = inject(DialogService);
  private readonly router = inject(Router);
  private readonly i18n = inject(TranslocoService);
  private readonly standing = inject(GoodStandingAction);

  constructor() {
    effect(() => {
      if (!this.auth.sessionExpired()) {
        return;
      }
      untracked(() => {
        this.dialogs
          .open<ConfirmDialogComponent, unknown, boolean>(ConfirmDialogComponent, {
            data: {
              title: this.i18n.translate('auth.sessionExpired'),
              message: this.i18n.translate('auth.sessionExpiredBody'),
              confirmLabel: this.i18n.translate('auth.signIn'),
              cancelLabel: this.i18n.translate('auth.ok'),
            },
            ariaLabel: this.i18n.translate('auth.sessionExpired'),
            unprompted: true,
          })
          .closed.subscribe((signIn) => {
            this.auth.dismissSessionExpired();
            if (!signIn) {
              return;
            }
            if (this.router.url.startsWith('/edit/')) {
              this.standing.run(() => undefined);
            } else {
              void this.router.navigate(['/sign-in'], { queryParams: { next: this.router.url } });
            }
          });
      });
    });
  }
}
