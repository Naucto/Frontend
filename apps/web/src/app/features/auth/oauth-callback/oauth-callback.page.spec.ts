import { ActivatedRoute, Router } from '@angular/router';
import { render, screen } from '@testing-library/angular';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { AuthStore } from '../../../core/auth/auth.store';
import { type OAuthProviderFlow } from '../../../core/auth/oauth/oauth-provider';
import { OAUTH_PROVIDERS } from '../../../core/auth/oauth/providers';
import { STORAGE_KEYS } from '../../../core/storage/local-storage';
import { installSessionStorage } from '../../../testing/memory-storage';
import { testProviders } from '../../../testing/providers';
import OAuthCallbackPage from './oauth-callback.page';

const prove = vi.fn(() => Promise.resolve({ google: { code: 'c', codeVerifier: 'v' } }));
const signIn = vi.fn(() => Promise.resolve({ access_token: 'tok', recent_for: 900 }));
const completeOAuth = vi.fn(() => Promise.resolve());
const postMessage = vi.fn();

/** A provider whose sign-in leaves the page: only what was stored says a popup is asking. */
const flow: OAuthProviderFlow = {
  id: 'google',
  label: 'Elsewhere',
  mark: { grid: [1, 1], rects: [] },
  kind: 'redirect',
  configured: () => true,
  address: () => Promise.resolve('https://example.test'),
  prove,
  signIn,
};

let navigated: ReturnType<typeof vi.spyOn>;

const comeBack = async (
  pending: { state: string; proof?: true; popup?: true },
  query: { state: string; code?: string; error?: string },
): Promise<void> => {
  installSessionStorage().setItem(
    STORAGE_KEYS.oauthState,
    JSON.stringify({ provider: 'google', next: '/games', ...pending }),
  );
  await render(OAuthCallbackPage, {
    inputs: query,
    providers: [
      ...testProviders(),
      { provide: ActivatedRoute, useValue: { snapshot: { data: { provider: 'google' } } } },
      { provide: OAUTH_PROVIDERS, useValue: [flow] },
      { provide: AuthStore, useValue: { completeOAuth, isAuthenticated: () => false } },
    ],
    configureTestBed: (bed) => {
      navigated = vi.spyOn(bed.inject(Router), 'navigateByUrl').mockResolvedValue(true);
    },
  });
};

describe('OAuthCallbackPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('opener', { postMessage });
    vi.spyOn(window, 'close').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('sends the code of somebody else’s attempt nowhere', async () => {
    await comeBack({ state: 'mine' }, { state: 'theirs', code: 'planted' });

    expect(await screen.findByText('That sign-in did not complete.')).toBeInTheDocument();
    expect(signIn).not.toHaveBeenCalled();
    expect(prove).not.toHaveBeenCalled();
    expect(completeOAuth).not.toHaveBeenCalled();
  });

  it('hands back the session of a sign-in that was asked over the editor', async () => {
    await comeBack({ state: 'mine', popup: true }, { state: 'mine', code: 'c' });

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(
        { type: 'naucto:oauth:success', state: 'mine', token: 'tok', recentFor: 900 },
        location.origin,
      );
    });
    expect(window.close).toHaveBeenCalled();
    expect(navigated).not.toHaveBeenCalled();
    expect(completeOAuth).not.toHaveBeenCalled();
  });

  it('hands a proof back to the page that asked, and signs nobody in', async () => {
    await comeBack({ state: 'mine', proof: true }, { state: 'mine', code: 'c' });

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(
        {
          type: 'naucto:oauth:proof',
          state: 'mine',
          proof: { google: { code: 'c', codeVerifier: 'v' } },
        },
        location.origin,
      );
    });
    expect(window.close).toHaveBeenCalled();
    expect(signIn).not.toHaveBeenCalled();
  });

  it('tells the page that asked when the person refused at the provider, and goes nowhere', async () => {
    await comeBack({ state: 'mine', proof: true }, { state: 'mine', error: 'access_denied' });

    await vi.waitFor(() => {
      expect(postMessage).toHaveBeenCalledWith(
        { type: 'naucto:oauth:error', state: 'mine', error: 'access_denied' },
        location.origin,
      );
    });
    expect(window.close).toHaveBeenCalled();
    expect(prove).not.toHaveBeenCalled();
    expect(navigated).not.toHaveBeenCalled();
  });

  it('signs in and goes where the person was going when nothing asked for a proof', async () => {
    await comeBack({ state: 'mine' }, { state: 'mine', code: 'c' });

    await vi.waitFor(() => {
      expect(navigated).toHaveBeenCalledWith('/games');
    });
    expect(completeOAuth).toHaveBeenCalledWith({ access_token: 'tok', recent_for: 900 });
    expect(postMessage).not.toHaveBeenCalled();
  });
});
