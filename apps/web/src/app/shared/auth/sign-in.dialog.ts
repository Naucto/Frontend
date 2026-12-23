import { DialogRef } from '@angular/cdk/dialog';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  signal,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { type AccountLinkRequiredDto } from '@naucto/api-client';
import { ButtonDirective, DialogShellComponent } from '@naucto/ui';

import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { SignInFormComponent, type SignInMode } from './sign-in-form.component';
import { signInHeadings } from './sign-in-headings';

const HEADINGS = signInHeadings({ title: 'auth.signIn', lead: 'auth.needAccount' });

/**
 * Sign in without leaving what you were doing.
 *
 * The routed page cannot serve here: navigating to it tears down the editor, its Y.Doc and the
 * session the reader was in the middle of opening, which is exactly the thing they were trying to
 * do. Closing with `true` means the caller may carry on.
 */
@Component({
  selector: 'nc-sign-in-dialog',
  imports: [TranslocoDirective, ButtonDirective, DialogShellComponent, SignInFormComponent],
  templateUrl: './sign-in.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SignInDialogComponent {
  readonly ref = inject<DialogRef<boolean>>(DialogRef);
  /** Where a redirecting provider comes back to, which is the page the reader is standing on. */
  protected readonly here = location.pathname + location.search;
  protected readonly overEditor = location.pathname.startsWith('/edit/');
  protected readonly mode = signal<SignInMode>('login');
  protected readonly heading = computed(() => HEADINGS[this.mode()]);
  protected readonly link = signal<AccountLinkRequiredDto | null>(null);
  protected readonly linking = signal(false);
  private readonly oauth = inject(OAuthService);
  /** The outside account being linked, which the title names once it is. */
  protected readonly outside = computed(() => {
    const link = this.link();
    return link ? this.oauth.provider(link.provider).label : '';
  });

  constructor() {
    effect(() => {
      this.ref.disableClose = this.linking();
    });
  }
}
