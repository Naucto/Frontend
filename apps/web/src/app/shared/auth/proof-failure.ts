import { ApiError } from '../../core/api/api-errors';
import { OAuthError } from '../../core/auth/oauth/oauth-provider';

/** What the server makes of a password given as a proof, as a key; null when it did not say. */
export function passwordRefusal(error: unknown): string | null {
  if (!(error instanceof ApiError)) {
    return null;
  }
  if (error.status === 429) {
    return 'auth.proof.tooMany';
  }
  return error.code === 'PROOF_REFUSED' ? 'auth.proof.wrongPassword' : null;
}

/**
 * What to say when an outside account opened in a window did not serve, as a key that takes the
 * `provider`. Null for a window the person closed: they know.
 */
export function outsideRefusal(error: unknown): string | null {
  if (error instanceof ApiError) {
    if (error.status === 429) {
      return 'auth.proof.tooMany';
    }
    return error.code === 'PROOF_REFUSED' ? 'auth.proof.otherAccount' : 'auth.oauthFailed';
  }
  if (error instanceof OAuthError && error.code === 'popup_closed') {
    return null;
  }
  return error instanceof OAuthError && error.code === 'popup_blocked'
    ? 'auth.proof.blocked'
    : 'auth.oauthFailed';
}
