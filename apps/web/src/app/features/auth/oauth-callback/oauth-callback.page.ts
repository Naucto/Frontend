import {
  ChangeDetectionStrategy,
  Component,
  inject,
  input,
  type OnInit,
  signal,
} from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { LcdComponent } from '@naucto/ui';

import { AuthStore } from '../../../core/auth/auth.store';
import { OAuthService } from '../../../core/auth/oauth/oauth.service';
import { type OAuthProviderId } from '../../../core/auth/oauth/oauth-provider';

/**
 * Landing page for every OAuth callback. Renders without the app shell so a popup flow stays
 * minimal; a redirect flow lands the whole app here and carries on to where it was going.
 */
@Component({
  selector: 'nc-oauth-callback-page',
  imports: [TranslocoDirective, LcdComponent],
  template: `
    <div *transloco="let t" class="mx-auto mt-8 w-full max-w-[360px]">
      <nc-lcd [minHeight]="64">{{ t(status()) }}</nc-lcd>
    </div>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class OAuthCallbackPage implements OnInit {
  readonly code = input<string>();
  readonly state = input<string>();
  readonly error = input<string>();
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly auth = inject(AuthStore);
  private readonly oauth = inject(OAuthService);
  protected readonly status = signal('auth.finishing');

  ngOnInit(): void {
    void this.run();
  }

  private async run(): Promise<void> {
    const provider = this.route.snapshot.data.provider as OAuthProviderId;
    let inPopup = this.oauth.provider(provider).kind === 'popup';
    const state = this.state() ?? '';
    let next: string | null = null;
    try {
      const pending = this.oauth.consume(provider, state);
      next = pending.next;
      inPopup ||= pending.proof === true || pending.popup === true;
      const code = this.code();
      if (this.error() !== undefined || code === undefined) {
        throw new Error(this.error() ?? 'missing_code');
      }
      if (pending.proof) {
        this.oauth.handBack(state, { proof: await this.oauth.finishProof(provider, code) });
        this.status.set('auth.oauthProven');
        return;
      }
      const session = await this.oauth.finishSignIn(provider, code);
      if (inPopup) {
        this.oauth.handBack(state, { session });
        this.status.set('auth.oauthDone');
        return;
      }
      await this.auth.completeOAuth(session);
      await this.router.navigateByUrl(next);
    } catch (error) {
      const toForm = (): void => {
        void this.router.navigate(['/sign-in'], { queryParams: next === null ? {} : { next } });
      };
      if (!inPopup && this.oauth.keepForForm(error)) {
        toForm();
        return;
      }
      // The provider's own wording stays off the screen: it is theirs, and it may say anything.
      this.status.set('auth.oauthFailed');
      if (inPopup) {
        this.oauth.handBack(state, { error });
        return;
      }
      setTimeout(toForm, 1500);
    }
  }
}
