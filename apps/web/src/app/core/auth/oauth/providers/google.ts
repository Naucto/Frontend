import { authControllerLoginWithGoogleCode } from '@naucto/api-client';

import { unwrap } from '../../../api/api-errors';
import { type OAuthProviderFlow } from '../oauth-provider';

export const google: OAuthProviderFlow = {
  id: 'google',
  label: 'Google',
  mark: {
    grid: [8, 8],
    rects: [
      [2, 0, 4, 1, '#ea4335'],
      [1, 1, 1, 1, '#ea4335'],
      [6, 1, 1, 1, '#ea4335'],
      [0, 2, 1, 2, '#ea4335'],
      [0, 4, 1, 2, '#fbbc05'],
      [1, 6, 1, 1, '#fbbc05'],
      [2, 7, 4, 1, '#34a853'],
      [6, 6, 1, 1, '#34a853'],
      [4, 4, 4, 1, '#4285f4'],
      [7, 5, 1, 1, '#4285f4'],
    ],
  },
  kind: 'redirect',
  configured: ({ google: cfg }) => cfg.clientId !== '' && cfg.redirectUri !== '',
  async address({ config: { google: cfg }, state, pkceChallenge, chooseAccount }) {
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.searchParams.set('client_id', cfg.clientId);
    url.searchParams.set('redirect_uri', cfg.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'openid email profile');
    url.searchParams.set('code_challenge', await pkceChallenge());
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('state', state);
    if (chooseAccount) {
      url.searchParams.set('prompt', 'select_account');
    }
    return url.toString();
  },
  prove: ({ code, verifier }) => Promise.resolve({ google: { code, codeVerifier: verifier() } }),
  async signIn({ code, verifier }) {
    return unwrap(
      await authControllerLoginWithGoogleCode({
        body: { code, codeVerifier: verifier() },
        credentials: 'include',
      }),
    );
  },
};
