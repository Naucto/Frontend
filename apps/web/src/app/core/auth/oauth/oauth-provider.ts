import { type AccessTokenResponseDto, type ProofDto } from '@naucto/api-client';
import { type PixelMark } from '@naucto/ui';

import { type AppConfig } from '../../config/app-config';

export type OAuthProviderId = 'google' | 'github' | 'microsoft';

export type OAuthErrorCode =
  | 'oauth_not_configured'
  | 'oauth_unknown_provider'
  | 'oauth_state_mismatch'
  | 'oauth_verifier_missing'
  | 'popup_blocked'
  | 'popup_closed'
  | 'popup_timeout';

/** A failure this app can name, as a code rather than a sentence, so nothing shows a provider's prose. */
export class OAuthError extends Error {
  constructor(readonly code: OAuthErrorCode) {
    super(code);
    this.name = 'OAuthError';
  }
}

/** Which account someone holds with a provider, as the server's routes take it. Good for one use. */
export type OutsideProof = Omit<ProofDto, 'password'>;

/** What a flow gets to write the address the browser is sent to. */
export interface OAuthStartContext {
  readonly config: AppConfig;
  /** Echoed back by the provider; `consume` refuses a callback that carries any other. */
  readonly state: string;
  /** Mints and stores a PKCE verifier, so `OAuthFinishContext.verifier` can hand it back later. */
  readonly pkceChallenge: () => Promise<string>;
  /**
   * Asks which account to use even when the provider would go on with the one it has open, which
   * may not be the one the person means to prove or to link.
   */
  readonly chooseAccount: boolean;
}

/** What a flow gets on the callback page, to turn the provider's code into something of ours. */
export interface OAuthFinishContext {
  readonly config: AppConfig;
  readonly code: string;
  /** The verifier `pkceChallenge` stored, taken once; throws when there is none. */
  readonly verifier: () => string;
}

/**
 * One way of signing in with someone else's account.
 *
 * `kind` is how a sign-in goes: a `redirect` replaces the page and comes back to the callback
 * route with the whole app; a `popup` keeps the page and gets its session posted back from the
 * popup's callback. A proof is always a popup, whatever the kind, since it is asked over something
 * the person is in the middle of, and so is a sign-in asked over the editor. Everything the
 * provider's own protocol needs (addresses, scopes, which end exchanges the code) stays in the
 * flow; the service only stores state, opens windows and completes the session.
 */
export interface OAuthProviderFlow {
  readonly id: OAuthProviderId;
  /** Button caption: the brand's own name, which is not translated. */
  readonly label: string;
  /** The brand's logo beside the caption, rect for rect from the design. */
  readonly mark: PixelMark;
  /** The logo standing alone and large, when scaling `mark` would coarsen it. */
  readonly largeMark?: PixelMark;
  readonly kind: 'redirect' | 'popup';
  /** Whether the server this build runs on registered a client with the provider. */
  configured(config: AppConfig): boolean;
  /** The provider's page that asks the person to sign in. */
  address(ctx: OAuthStartContext): Promise<string>;
  /** What the code the provider sent back proves, for a route of ours that asks for it. */
  prove(ctx: OAuthFinishContext): Promise<OutsideProof>;
  /** Signs in with the code the provider sent back. */
  signIn(ctx: OAuthFinishContext): Promise<AccessTokenResponseDto>;
}
