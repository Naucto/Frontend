import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { ToastService } from '@naucto/ui';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { holdLimits, neverAnswer } from '../../testing/limits';
import { testProviders } from '../../testing/providers';
import { SignInSettingsComponent } from './sign-in-settings.component';

const realFetch = globalThis.fetch;
const show = vi.fn();
const prove = vi.fn();
let suspension: object | null;
let configured: boolean;

const mark = { grid: [1, 1], rects: [] };
const link = {
  id: uuidOf(1),
  provider: 'google',
  label: 'lena@elsewhere.test',
  createdAt: '2026-12-01T00:00:00.000Z',
};

/** The list, and `write` for the link or the unlink. */
const mount = async (
  write: { status: number; body?: unknown },
  list: object = { hasPassword: true, canUnlink: true, links: [link] },
): Promise<() => void> => {
  globalThis.fetch = ((request: Request) => {
    const { status, body } = request.method === 'GET' ? { status: 200, body: list } : write;
    return Promise.resolve(
      new Response(body === undefined ? null : JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      }),
    );
  }) as unknown as typeof fetch;
  const { fixture } = await render(SignInSettingsComponent, {
    inputs: { hasPassword: true },
    providers: [
      ...testProviders(),
      { provide: ToastService, useValue: { show } },
      {
        provide: AuthStore,
        useValue: {
          user: () => ({ email: 'lena@naucto.test' }),
          suspension: () => suspension,
          isAuthenticated: () => true,
          isRecent: () => true,
          refresh: () => Promise.resolve(null),
        },
      },
      {
        provide: OAuthService,
        useValue: {
          providers: () => [
            { id: 'google', label: 'Elsewhere', mark },
            { id: 'github', label: 'Somewhere', mark },
          ],
          provider: () => ({ id: 'google', label: 'Elsewhere', mark }),
          isConfigured: () => configured,
          prove,
        },
      },
    ],
  });
  return () => {
    fixture.destroy();
  };
};

const press = async (name: string): Promise<void> => {
  await userEvent.click(await screen.findByRole('button', { name }));
};

describe('SignInSettingsComponent', () => {
  beforeEach(() => {
    show.mockReset();
    prove.mockReset().mockResolvedValue({ github: { code: 'c' } });
    suspension = null;
    configured = true;
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('opens no window for a suspended account, and says why', async () => {
    suspension = { since: '2026-12-01T00:00:00.000Z', until: null };
    await mount({ status: 201 });
    await press('Link Somewhere');

    expect(prove).not.toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith(
      'Your account is suspended, so this is not available for now.',
      'warning',
    );
  });

  it.each([
    [
      'ACCOUNT_SUSPENDED',
      'Your account is suspended, so this is not available for now.',
      'warning',
    ],
    // Nothing was to be proven of this account: it is the sign-in that did not go through.
    ['PROOF_REFUSED', 'That sign-in did not complete.', 'error'],
  ])('says what %s means for a link', async (code, said, tone) => {
    await mount({ status: 403, body: { code } });
    await press('Link Somewhere');

    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledWith(said, tone);
    });
  });

  it('takes a link already gone for unlinked', async () => {
    await mount({ status: 404, body: {} });
    await press('Unlink Elsewhere, lena@elsewhere.test');
    await press('Unlink');

    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledWith('Elsewhere is unlinked', 'success');
    });
  });

  it('closes on the last way in, which trying again does not change', async () => {
    await mount({ status: 409, body: { code: 'LAST_SIGN_IN_METHOD' } });
    await press('Unlink Elsewhere, lena@elsewhere.test');
    await press('Unlink');

    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledWith(
        'Elsewhere is your only way in. Set a password or link another account to unlink it.',
        'warning',
      );
    });
    expect(show).toHaveBeenCalledOnce();
    await vi.waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('calls one account the only way in when the server says so, and not for being alone', async () => {
    await mount({ status: 204 });
    expect(
      await screen.findByRole('button', { name: 'Unlink Elsewhere, lena@elsewhere.test' }),
    ).toBeEnabled();
    expect(screen.queryByText(/your only way in/)).toBeNull();
  });

  it('offers no link with a provider this server does not know', async () => {
    configured = false;
    await mount({ status: 204 });
    const button = await screen.findByRole('button', { name: 'Link Somewhere' });

    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'Not configured on this server.');
  });

  it('closes the provider’s window with the settings', async () => {
    prove.mockReturnValue(new Promise(() => undefined));
    const leave = await mount({ status: 201 });
    await press('Link Somewhere');
    const [, signal] = prove.mock.lastCall as [string, AbortSignal];

    expect(signal.aborted).toBe(false);
    leave();
    expect(signal.aborted).toBe(true);
  });

  it('drops an unlink once it waited long enough, and says to try again', async () => {
    const runOut = holdLimits();
    await mount({ status: 204 });
    await screen.findByRole('button', { name: 'Unlink Elsewhere, lena@elsewhere.test' });
    const taken = neverAnswer();
    await press('Unlink Elsewhere, lena@elsewhere.test');
    await press('Unlink');
    await vi.waitFor(() => {
      expect(taken).toHaveLength(1);
    });

    runOut();
    expect(taken[0]?.signal.aborted).toBe(true);
    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledWith(
        'Could not unlink Elsewhere. Try again in a moment.',
        'error',
      );
    });
    vi.restoreAllMocks();
  });

  it('gives up on a link in time, then shows whether it was made', async () => {
    const runOut = holdLimits();
    await mount({ status: 201 });
    await screen.findByRole('button', { name: 'Link Somewhere' });
    const taken = neverAnswer();
    await press('Link Somewhere');
    await vi.waitFor(() => {
      expect(taken).toHaveLength(1);
    });
    expect(screen.getByRole('button', { name: 'Link Somewhere' })).toBeDisabled();

    // The server took it, and only its answer was lost.
    globalThis.fetch = () =>
      Promise.resolve(
        new Response(
          JSON.stringify({
            hasPassword: true,
            canUnlink: true,
            links: [link, { ...link, id: uuidOf(2), provider: 'github', label: 'lena' }],
          }),
          { headers: { 'content-type': 'application/json' } },
        ),
      );
    runOut();
    expect(await screen.findByRole('button', { name: /^Unlink .*, lena$/ })).toBeEnabled();
    expect(show).toHaveBeenCalledWith('That sign-in did not complete.', 'error');
    vi.restoreAllMocks();
  });
});
