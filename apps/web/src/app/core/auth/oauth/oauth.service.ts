import { inject, Injectable } from '@angular/core';
import { type AccessTokenResponseDto } from '@naucto/api-client';

import { ApiError } from '../../api/api-errors';
import { AppConfigService } from '../../config/app-config';
import { readJson, remove, STORAGE_KEYS, writeJson } from '../../storage/local-storage';
import { AuthStore } from '../auth.store';
import { pkceChallenge, randomString } from '../pkce';
import {
  OAuthError,
  type OAuthFinishContext,
  type OAuthProviderFlow,
  type OAuthProviderId,
  type OutsideProof,
} from './oauth-provider';
import { OAUTH_PROVIDERS } from './providers';

interface PendingOAuth {
  provider: OAuthProviderId;
  state: string;
  next: string;
  /** Set when the popup is to hand back what it proves rather than sign anybody in. */
  proof?: true;
  /** Set when a sign-in that would leave the page was opened in a popup instead. */
  popup?: true;
}

/** What a popup's callback page hands back to the page that opened it. */
export type OAuthHandBack =
  { session: AccessTokenResponseDto } | { proof: OutsideProof } | { error: unknown };

/** What the server answers a sign-in it turns down for something the person can act on. */
const ANSWERABLE: readonly unknown[] = ['ACCOUNT_LINK_REQUIRED', 'EMAIL_NOT_VERIFIED'];

/**
 * `success` and `error` keep the fields they always had: a tab opened before a deployment still
 * listens for them, while the popup it opens runs the new build.
 */
type PopupAnswer =
  | { type: 'naucto:oauth:success'; token: string; recentFor: number }
  | { type: 'naucto:oauth:proof'; proof: OutsideProof };
/**
 * `state` says which attempt the answer is for. The popup's callback has checked it against the one
 * it was opened with, and the page checks it again: any other window of this origin may post here.
 */
type PopupMessage = { state: string } & (
  | PopupAnswer
  | {
      type: 'naucto:oauth:error';
      error: string;
      /** The server's own refusal, when that is what stopped it. */
      refusal?: { status: number; body: unknown };
    }
);

/** Room for a password looked up and a second factor; what the popup proves is good for as long. */
const POPUP_TIMEOUT_MS = 10 * 60_000;
const POPUP_CLOSED_POLL_MS = 500;

/**
 * Resolves with what the popup's callback posts back, from this origin and for `state` only.
 *
 * A message is the only thing the popup can send, and two of its endings send none: a window
 * closed by hand, and the provider's own error page, where nothing of ours ever runs. Either
 * would leave the caller waiting for good, so the window is watched as well as listened to.
 */
function awaitPopup(popup: Window, state: string, signal?: AbortSignal): Promise<PopupAnswer> {
  return new Promise<PopupAnswer>((resolve, reject) => {
    const settle = (outcome: () => void): void => {
      clearInterval(closedPoll);
      clearTimeout(timer);
      window.removeEventListener('message', onMessage);
      signal?.removeEventListener('abort', onAbort);
      outcome();
    };
    const onMessage = (event: MessageEvent<PopupMessage | null>): void => {
      const answer = event.data;
      if (event.origin !== location.origin || answer?.state !== state) {
        return;
      }
      if (answer.type === 'naucto:oauth:error') {
        settle(() => {
          reject(
            answer.refusal
              ? ApiError.from(answer.refusal.status, answer.refusal.body)
              : new Error(answer.error),
          );
        });
      } else if (answer.type === 'naucto:oauth:success' || answer.type === 'naucto:oauth:proof') {
        settle(() => {
          resolve(answer);
        });
      }
    };
    let seenClosed = false;
    const closedPoll = setInterval(() => {
      if (!popup.closed) {
        return;
      }
      // The callback posts its answer, then closes the window, and a busy page may see the second
      // first: an answer already on its way has until the next look.
      if (!seenClosed) {
        seenClosed = true;
      } else {
        settle(() => {
          reject(new OAuthError('popup_closed'));
        });
      }
    }, POPUP_CLOSED_POLL_MS);
    const timer = setTimeout(() => {
      popup.close();
      settle(() => {
        reject(new OAuthError('popup_timeout'));
      });
    }, POPUP_TIMEOUT_MS);
    const onAbort = (): void => {
      popup.close();
      settle(() => {
        reject(new OAuthError('popup_closed'));
      });
    };
    window.addEventListener('message', onMessage);
    signal?.addEventListener('abort', onAbort);
  });
}

/**
 * Sends someone off to an OAuth provider and takes them back in.
 *
 * State and verifier live in sessionStorage only, which a popup inherits a copy of when it opens.
 */
@Injectable({ providedIn: 'root' })
export class OAuthService {
  private readonly config = inject(AppConfigService);
  private readonly auth = inject(AuthStore);
  private readonly flows = inject(OAUTH_PROVIDERS);
  private popup: Window | null = null;
  /**
   * What stopped a sign-in that left the page, for the form it comes back to. The server only said
   * it once the page was back, on the callback route, so it has one navigation inside the app to
   * live through and memory is enough. It stays there alone: the token it may carry cannot be told
   * from one planted on somebody, and an address or a storage could be made to hold that.
   */
  private refusal: ApiError | null = null;

  providers(): readonly OAuthProviderFlow[] {
    return this.flows;
  }

  provider(id: OAuthProviderId): OAuthProviderFlow {
    const flow = this.flows.find((candidate) => candidate.id === id);
    if (!flow) {
      throw new OAuthError('oauth_unknown_provider');
    }
    return flow;
  }

  isConfigured(id: OAuthProviderId): boolean {
    return this.provider(id).configured(this.config.config());
  }

  /** Stores what the callback needs and answers the provider's address. */
  private async prepare(
    id: OAuthProviderId,
    pending: Omit<PendingOAuth, 'provider' | 'state'>,
  ): Promise<{ url: string; state: string }> {
    const flow = this.provider(id);
    const config = this.config.config();
    if (!flow.configured(config)) {
      throw new OAuthError('oauth_not_configured');
    }
    const state = randomString(16);
    writeJson(
      STORAGE_KEYS.oauthState,
      { provider: id, state, ...pending } satisfies PendingOAuth,
      sessionStorage,
    );
    const url = await flow.address({
      config,
      state,
      pkceChallenge: () => {
        const verifier = randomString(48);
        writeJson(STORAGE_KEYS.pkceVerifier, verifier, sessionStorage);
        return pkceChallenge(verifier);
      },
      chooseAccount: pending.proof === true,
    });
    return { url, state };
  }

  /**
   * A window of its own each time: one left open keeps the state it was opened with, and would
   * refuse the answer to this one.
   */
  private openPopup(
    { url, state }: { url: string; state: string },
    signal?: AbortSignal,
  ): Promise<PopupAnswer> {
    if (signal?.aborted) {
      throw new OAuthError('popup_closed');
    }
    this.popup?.close();
    this.popup = window.open(url, '_blank', 'popup,width=520,height=640');
    // The window took its own copy as it opened; one left here would answer a later callback.
    this.abandon();
    if (!this.popup) {
      throw new OAuthError('popup_blocked');
    }
    return awaitPopup(this.popup, state, signal);
  }

  /**
   * Resolves `'left-page'` when the browser is being redirected — the session will be completed
   * by the callback page — and `'signed-in'` when a popup flow completed it here. `staying` keeps
   * the page whatever the provider's way: it holds what leaving would lose. Aborted, it closes the
   * window and drops its answer, as in `prove`.
   */
  async start(
    id: OAuthProviderId,
    next = '/hub',
    staying?: AbortSignal,
  ): Promise<'left-page' | 'signed-in'> {
    const prepared = await this.prepare(id, { next, ...(staying && { popup: true }) });
    if (this.provider(id).kind === 'redirect' && !staying) {
      location.assign(prepared.url);
      return 'left-page';
    }
    const answer = await this.openPopup(prepared, staying);
    if (answer.type !== 'naucto:oauth:success') {
      throw new OAuthError('oauth_state_mismatch');
    }
    await this.auth.completeOAuth({ access_token: answer.token, recent_for: answer.recentFor });
    return 'signed-in';
  }

  /**
   * Which account the person holds with the provider, asked in a popup so the page they are on
   * keeps what they typed. To be called on a press: a browser opens no window otherwise. `signal`
   * closes the window and drops its answer: whoever left what asked no longer wants it.
   */
  async prove(id: OAuthProviderId, signal?: AbortSignal): Promise<OutsideProof> {
    const answer = await this.openPopup(await this.prepare(id, { next: '/', proof: true }), signal);
    if (answer.type !== 'naucto:oauth:proof') {
      throw new OAuthError('oauth_state_mismatch');
    }
    return answer.proof;
  }

  /** Forgets a flow that left and never came back, so no later callback can match its state. */
  abandon(): void {
    remove(STORAGE_KEYS.oauthState, sessionStorage);
    remove(STORAGE_KEYS.pkceVerifier, sessionStorage);
  }

  /** Validates state and returns where to go next; throws on mismatch. */
  consume(provider: OAuthProviderId, state: string): PendingOAuth {
    const pending = readJson<PendingOAuth | null>(STORAGE_KEYS.oauthState, null, sessionStorage);
    remove(STORAGE_KEYS.oauthState, sessionStorage);
    if (pending?.provider !== provider || pending.state !== state) {
      throw new OAuthError('oauth_state_mismatch');
    }
    return pending;
  }

  private takeVerifier(): string {
    const verifier = readJson<string>(STORAGE_KEYS.pkceVerifier, '', sessionStorage);
    remove(STORAGE_KEYS.pkceVerifier, sessionStorage);
    if (!verifier) {
      throw new OAuthError('oauth_verifier_missing');
    }
    return verifier;
  }

  /** On the callback page: signs in with the code the provider sent back. */
  finishSignIn(id: OAuthProviderId, code: string): Promise<AccessTokenResponseDto> {
    return this.provider(id).signIn(this.finishing(code));
  }

  /** On a popup's callback page: what that code proves, for the page that asked. */
  finishProof(id: OAuthProviderId, code: string): Promise<OutsideProof> {
    return this.provider(id).prove(this.finishing(code));
  }

  private finishing(code: string): OAuthFinishContext {
    return { config: this.config.config(), code, verifier: () => this.takeVerifier() };
  }

  /**
   * On the callback page: keeps the failure for the form when it can be answered there. Not while
   * somebody is signed in, from another tab: no form opens, and the next one would be another
   * person's.
   */
  keepForForm(error: unknown): boolean {
    this.refusal =
      !this.auth.isAuthenticated() && error instanceof ApiError && ANSWERABLE.includes(error.code)
        ? error
        : null;
    return this.refusal !== null;
  }

  /** What the form has to answer first, once. */
  takeRefusal(): ApiError | null {
    const { refusal } = this;
    this.refusal = null;
    return refusal;
  }

  /** On a popup's callback page: gives the outcome to the page that opened it, and closes. */
  handBack(state: string, result: OAuthHandBack): void {
    let message: PopupMessage;
    if ('session' in result) {
      const { access_token: token, recent_for: recentFor } = result.session;
      message = { type: 'naucto:oauth:success', state, token, recentFor };
    } else if ('proof' in result) {
      message = { type: 'naucto:oauth:proof', state, proof: result.proof };
    } else {
      const { error } = result;
      message = {
        type: 'naucto:oauth:error',
        state,
        error: error instanceof Error ? error.message : 'oauth_failed',
        ...(error instanceof ApiError
          ? { refusal: { status: error.status, body: error.body } }
          : {}),
      };
    }
    (window.opener as Window | null)?.postMessage(message, location.origin);
    window.close();
  }
}
