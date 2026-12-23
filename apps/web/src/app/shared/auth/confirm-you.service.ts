import { inject, Injectable } from '@angular/core';
import { TranslocoService } from '@jsverse/transloco';
import { DialogService } from '@naucto/ui';
import { firstValueFrom } from 'rxjs';

import { ANSWER_MS, answeredWithin } from '../../core/api/answered-within';
import { methodsAsked } from '../../core/auth/reauthentication';
import type { ConfirmYouDialog, ConfirmYouDialogData } from './confirm-you.dialog';

/**
 * Sends a change the server may refuse because the last sign-in is too old: then asks who this is
 * over the page, and sends it again. For a change with no dialog of its own; one that has a dialog
 * asks inside it, so nobody goes through two in a row.
 */
@Injectable({ providedIn: 'root' })
export class ConfirmYou {
  private readonly dialogs = inject(DialogService);
  private readonly i18n = inject(TranslocoService);

  /**
   * Resolves `false` when the person backed out: nothing changed. Any other failure is thrown, a
   * try that went unanswered for too long among them (`isUnanswered`).
   */
  async send(change: (limit: AbortSignal) => Promise<void>): Promise<boolean> {
    try {
      await answeredWithin(ANSWER_MS, change);
      return true;
    } catch (error) {
      const methods = methodsAsked(error);
      if (!methods) {
        throw error;
      }
      const { ConfirmYouDialog: dialog } = await import('./confirm-you.dialog');
      const proven = await firstValueFrom(
        this.dialogs.open<ConfirmYouDialog, ConfirmYouDialogData, boolean>(dialog, {
          data: { methods },
          width: '436px',
          ariaLabel: this.i18n.translate('auth.proof.title'),
        }).closed,
      );
      if (proven !== true) {
        return false;
      }
      await answeredWithin(ANSWER_MS, change);
      return true;
    }
  }
}
