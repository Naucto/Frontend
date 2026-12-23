import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import { type SignInMethod } from '@naucto/api-client';
import { BrandMarkComponent, ButtonDirective, ToastService } from '@naucto/ui';

import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { type OAuthProviderFlow, type OutsideProof } from '../../core/auth/oauth/oauth-provider';
import { outsideRefusal } from './proof-failure';

/**
 * "Continue with …", once per outside account that can say who this is. The provider opens in a
 * window of its own, so what is being typed under it stays, and what it answers goes to `accept`:
 * proving who is signed in again, unless the host has another use for it. Taken off the screen, or
 * down because the host found another way meanwhile, it closes that window and wants no answer.
 */
@Component({
  selector: 'nc-provider-proofs',
  imports: [TranslocoDirective, BrandMarkComponent, ButtonDirective],
  templateUrl: './provider-proofs.component.html',
  host: { class: 'grid gap-2' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ProviderProofsComponent {
  /** The ways in the account has; a password among them is the host's to ask for. */
  readonly methods = input.required<readonly SignInMethod[]>();
  readonly disabled = input(false);
  readonly accept = input<(proof: OutsideProof) => Promise<void>>((proof) =>
    this.auth.reauthenticate(proof),
  );
  readonly accepted = output();

  private readonly auth = inject(AuthStore);
  private readonly oauth = inject(OAuthService);
  private readonly toasts = inject(ToastService);
  private readonly i18n = inject(TranslocoService);
  protected readonly busy = signal(false);
  protected readonly providers = computed(() =>
    this.oauth.providers().filter((flow) => this.methods().includes(flow.id)),
  );

  /** Aborted once these buttons are gone. */
  private readonly gone = new AbortController();

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.gone.abort();
    });
    const host = inject<ElementRef<HTMLElement>>(ElementRef);
    // Put up in place of the button that was pressed, which took the focus with it.
    afterNextRender(() => {
      const { activeElement, body } = host.nativeElement.ownerDocument;
      if (activeElement === body) {
        host.nativeElement.querySelector('button')?.focus();
      }
    });
  }

  protected async prove(flow: OAuthProviderFlow): Promise<void> {
    this.busy.set(true);
    try {
      const proof = await this.oauth.prove(flow.id, this.gone.signal);
      if (this.disabled() || this.gone.signal.aborted) {
        return;
      }
      await this.accept()(proof);
      if (!this.gone.signal.aborted) {
        this.accepted.emit();
      }
    } catch (error) {
      const said = outsideRefusal(error);
      if (said) {
        this.toasts.show(this.i18n.translate(said, { provider: flow.label }), 'error');
      }
    } finally {
      this.busy.set(false);
    }
  }
}
