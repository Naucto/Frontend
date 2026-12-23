import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { installSessionStorage } from '../../../testing/memory-storage';
import { ApiError } from '../../api/api-errors';
import { AuthStore } from '../auth.store';
import { OAuthService } from './oauth.service';
import { type OAuthProviderFlow } from './oauth-provider';
import { OAUTH_PROVIDERS } from './providers';

/** Stands for any provider that answers in a popup; its id is only a slot in the registry. */
const viaPopup: OAuthProviderFlow = {
  id: 'microsoft',
  label: 'Elsewhere',
  mark: { grid: [1, 1], rects: [] },
  kind: 'popup',
  configured: () => true,
  address: ({ state, chooseAccount }) =>
    Promise.resolve(
      `https://example.test/authorize?state=${state}&choose=${String(chooseAccount)}`,
    ),
  prove: ({ code }) => Promise.resolve({ github: { code } }),
  signIn: () => Promise.resolve({ access_token: 'never', recent_for: 0 }),
};

const unconfigured: OAuthProviderFlow = { ...viaPopup, id: 'github', configured: () => false };

/** A sign-in with this one leaves the page; a proof must not. */
const viaRedirect: OAuthProviderFlow = { ...viaPopup, id: 'google', kind: 'redirect' };

function popupWindow(): { closed: boolean; close: ReturnType<typeof vi.fn> } {
  return { closed: false, close: vi.fn() };
}

/** The state the last window was opened with, which its callback page answers for. */
const stateSent = (): string | null => {
  const opened = vi.mocked(window.open).mock.lastCall?.[0];
  return new URL(String(opened)).searchParams.get('state');
};

function postFromPopup(data: object, state = stateSent(), origin = location.origin): void {
  window.dispatchEvent(new MessageEvent('message', { data: { state, ...data }, origin }));
}

describe('OAuthService', () => {
  const completeOAuth = vi.fn(() => Promise.resolve());
  let signedIn: boolean;
  let setItem: ReturnType<typeof vi.spyOn>;
  let popup: ReturnType<typeof popupWindow>;

  beforeEach(() => {
    vi.useFakeTimers();
    completeOAuth.mockClear();
    signedIn = false;
    setItem = vi.spyOn(installSessionStorage(), 'setItem');
    popup = popupWindow();
    vi.spyOn(window, 'open').mockReturnValue(popup as unknown as Window);
    TestBed.configureTestingModule({
      providers: [
        { provide: OAUTH_PROVIDERS, useValue: [viaPopup, unconfigured, viaRedirect] },
        { provide: AuthStore, useValue: { completeOAuth, isAuthenticated: () => signedIn } },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const service = (): OAuthService => TestBed.inject(OAuthService);

  it('completes the session once, from the message the popup posts back', async () => {
    const started = service().start(viaPopup.id);
    await vi.advanceTimersByTimeAsync(0);
    postFromPopup({ type: 'naucto:oauth:success', token: 'tok', recentFor: 900 });
    postFromPopup({ type: 'naucto:oauth:success', token: 'tok', recentFor: 900 });

    await expect(started).resolves.toBe('signed-in');
    expect(completeOAuth).toHaveBeenCalledTimes(1);
    expect(completeOAuth).toHaveBeenCalledWith({ access_token: 'tok', recent_for: 900 });
  });

  it('signs in from a popup where the page has to stay, and closes it with what asked', async () => {
    const started = service().start(viaRedirect.id, '/edit/1', new AbortController().signal);
    await vi.advanceTimersByTimeAsync(0);
    postFromPopup({ type: 'naucto:oauth:success', token: 'tok', recentFor: 900 });
    await expect(started).resolves.toBe('signed-in');

    const asked = new AbortController();
    const left = expect(service().start(viaRedirect.id, '/edit/1', asked.signal)).rejects.toThrow(
      'popup_closed',
    );
    await vi.advanceTimersByTimeAsync(0);
    popup.close.mockClear();
    asked.abort();
    await left;
    expect(popup.close).toHaveBeenCalledOnce();
    postFromPopup({ type: 'naucto:oauth:success', token: 'late', recentFor: 900 });
    await vi.advanceTimersByTimeAsync(0);
    expect(completeOAuth).toHaveBeenCalledOnce();
  });

  it('gives up when the popup is closed, and stops listening', async () => {
    const started = expect(service().start(viaPopup.id)).rejects.toThrow('popup_closed');
    await vi.advanceTimersByTimeAsync(0);
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(1000);

    await started;
    postFromPopup({ type: 'naucto:oauth:success', token: 'late' });
    await vi.advanceTimersByTimeAsync(0);
    expect(completeOAuth).not.toHaveBeenCalled();
  });

  it('reads an answer that arrives after its window was seen closed', async () => {
    const proof = service().prove(viaRedirect.id);
    await vi.advanceTimersByTimeAsync(0);
    popup.closed = true;
    await vi.advanceTimersByTimeAsync(600);
    postFromPopup({ type: 'naucto:oauth:proof', proof: { github: { code: 'c' } } });

    await expect(proof).resolves.toEqual({ github: { code: 'c' } });
  });

  it('gives up after ten minutes and takes the popup down with it', async () => {
    const started = expect(service().start(viaPopup.id)).rejects.toThrow('popup_timeout');
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    await started;
    expect(popup.close).toHaveBeenCalledTimes(1);
  });

  it('refuses a provider the server did not configure before writing any state', async () => {
    await expect(service().start(unconfigured.id)).rejects.toThrow('oauth_not_configured');

    expect(setItem).not.toHaveBeenCalled();
    expect(window.open).not.toHaveBeenCalled();
  });

  it('proves an account in a popup, whatever the way its sign-in goes', async () => {
    const proof = service().prove(viaRedirect.id);
    await vi.advanceTimersByTimeAsync(0);
    postFromPopup({ type: 'naucto:oauth:proof', proof: { github: { code: 'c' } } });

    await expect(proof).resolves.toEqual({ github: { code: 'c' } });
    expect(window.open).toHaveBeenCalledWith(
      expect.stringContaining('choose=true'),
      '_blank',
      expect.any(String),
    );
    expect(completeOAuth).not.toHaveBeenCalled();
  });

  it('closes the window of an attempt left open before it opens another', async () => {
    void service()
      .prove(viaRedirect.id)
      .catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);
    void service()
      .prove(viaRedirect.id)
      .catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    expect(popup.close).toHaveBeenCalledTimes(1);
    expect(window.open).toHaveBeenCalledTimes(2);
  });

  it('says so when the browser refuses the window', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);

    await expect(service().prove(viaRedirect.id)).rejects.toThrow('popup_blocked');
  });

  it('takes no answer but the one to the attempt it made', async () => {
    const proof = service().prove(viaRedirect.id);
    await vi.advanceTimersByTimeAsync(0);
    postFromPopup({ type: 'naucto:oauth:proof', proof: { github: { code: 'planted' } } }, 'other');
    postFromPopup({ type: 'naucto:oauth:error', error: 'planted' }, 'other');
    postFromPopup(
      { type: 'naucto:oauth:proof', proof: { github: { code: 'planted' } } },
      stateSent(),
      'https://elsewhere.test',
    );
    postFromPopup({ type: 'naucto:oauth:proof', proof: { github: { code: 'mine' } } });

    await expect(proof).resolves.toEqual({ github: { code: 'mine' } });
  });

  it('hands on the refusal of the server, for the attempt it made and no other', async () => {
    const body = { code: 'ACCOUNT_LINK_REQUIRED', pendingLink: 'mine' };
    const started = service()
      .start(viaPopup.id)
      .catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(0);
    const refused = { type: 'naucto:oauth:error', error: 'no' };
    postFromPopup(
      { ...refused, refusal: { status: 409, body: { ...body, pendingLink: 'planted' } } },
      'other',
    );
    postFromPopup({ ...refused, refusal: { status: 409, body } });

    await expect(started).resolves.toMatchObject({ status: 409, code: body.code, body });
  });

  it('gives the form what stopped a sign-in that left the page, once', () => {
    const refusal = new ApiError(409, 'no', 'ACCOUNT_LINK_REQUIRED');

    expect(service().keepForForm(new ApiError(502, 'down'))).toBe(false);
    expect(service().keepForForm(refusal)).toBe(true);
    expect(service().takeRefusal()).toBe(refusal);
    expect(service().takeRefusal()).toBeNull();
    expect(setItem).not.toHaveBeenCalled();
  });

  it('keeps no refusal while somebody is signed in, whom the next form is not for', () => {
    signedIn = true;

    expect(service().keepForForm(new ApiError(409, 'no', 'ACCOUNT_LINK_REQUIRED'))).toBe(false);
    signedIn = false;
    expect(service().takeRefusal()).toBeNull();
  });

  it('closes the window and drops its answer once whoever asked is gone', async () => {
    const gone = new AbortController();
    const proof = expect(service().prove(viaRedirect.id, gone.signal)).rejects.toThrow(
      'popup_closed',
    );
    await vi.advanceTimersByTimeAsync(0);
    gone.abort();

    await proof;
    expect(popup.close).toHaveBeenCalledTimes(1);
  });

  it('opens no window for somebody already gone', async () => {
    await expect(service().prove(viaRedirect.id, AbortSignal.abort())).rejects.toThrow(
      'popup_closed',
    );
    expect(window.open).not.toHaveBeenCalled();
  });

  it('keeps nothing of an attempt once its window has its own copy', async () => {
    void service()
      .prove(viaRedirect.id)
      .catch(() => undefined);
    await vi.advanceTimersByTimeAsync(0);

    expect(setItem).toHaveBeenCalled();
    expect(() => service().consume(viaRedirect.id, String(stateSent()))).toThrow(
      'oauth_state_mismatch',
    );
  });
});
