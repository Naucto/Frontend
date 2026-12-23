import { authControllerLoginWithMicrosoft } from '@naucto/api-client';

import { unwrap } from '../../../api/api-errors';
import { type OAuthFinishContext, type OAuthProviderFlow } from '../oauth-provider';

const SCOPE = 'openid email profile';

/** The ID token the code is worth, which is what our backend reads. */
async function idToken({
  config: { microsoft: cfg },
  code,
  verifier,
}: OAuthFinishContext): Promise<string> {
  const tokenRes = await fetch(
    `https://login.microsoftonline.com/${cfg.tenantId}/oauth2/v2.0/token`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: cfg.clientId,
        grant_type: 'authorization_code',
        code,
        redirect_uri: cfg.redirectUri,
        code_verifier: verifier(),
        scope: SCOPE,
      }),
    },
  );
  const json = (await tokenRes.json()) as { id_token?: string; error_description?: string };
  if (!json.id_token) {
    throw new Error(json.error_description ?? 'microsoft_token_failed');
  }
  return json.id_token;
}

/**
 * Registered with Microsoft as a single-page app, so the code is exchanged here, in the popup's
 * callback, and only the resulting id_token goes to our backend.
 */
export const microsoft: OAuthProviderFlow = {
  id: 'microsoft',
  label: 'Microsoft',
  mark: {
    grid: [7, 7],
    rects: [
      [0, 0, 3, 3, '#f25022'],
      [4, 0, 3, 3, '#7fba00'],
      [0, 4, 3, 3, '#00a4ef'],
      [4, 4, 3, 3, '#ffb900'],
    ],
  },
  // On three screen pixels to a cell, with the thin gap the logo has at this size.
  largeMark: {
    grid: [21, 21],
    rects: [
      [0, 0, 10, 10, '#f25022'],
      [11, 0, 10, 10, '#7fba00'],
      [0, 11, 10, 10, '#00a4ef'],
      [11, 11, 10, 10, '#ffb900'],
    ],
  },
  kind: 'popup',
  configured: ({ microsoft: cfg }) => cfg.clientId !== '' && cfg.redirectUri !== '',
  async address({ config: { microsoft: cfg }, state, pkceChallenge }) {
    const url = new URL(`https://login.microsoftonline.com/${cfg.tenantId}/oauth2/v2.0/authorize`);
    url.searchParams.set('client_id', cfg.clientId);
    url.searchParams.set('redirect_uri', cfg.redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', SCOPE);
    url.searchParams.set('code_challenge', await pkceChallenge());
    url.searchParams.set('code_challenge_method', 'S256');
    url.searchParams.set('state', state);
    url.searchParams.set('prompt', 'select_account');
    return url.toString();
  },
  prove: async (ctx) => ({ microsoft: { token: await idToken(ctx) } }),
  async signIn(ctx) {
    return unwrap(
      await authControllerLoginWithMicrosoft({
        body: { token: await idToken(ctx) },
        credentials: 'include',
      }),
    );
  },
};
