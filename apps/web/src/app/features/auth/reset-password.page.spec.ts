import { client } from '@naucto/api-client';
import { ToastService } from '@naucto/ui';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { ApiError } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { testProviders } from '../../testing/providers';
import ResetPasswordPage from './reset-password.page';

async function renderPage(
  resetPassword: (token: string, password: string) => Promise<void>,
): Promise<string[]> {
  const shown: string[] = [];
  await render(ResetPasswordPage, {
    inputs: { token: 'the-token' },
    routes: [{ path: 'hub', children: [] }],
    providers: [
      ...testProviders(),
      { provide: AuthStore, useValue: { resetPassword } },
      { provide: ToastService, useValue: { show: (text: string) => shown.push(text) } },
    ],
  });
  return shown;
}

describe('ResetPasswordPage', () => {
  it('states the password rule the API gives', async () => {
    const realFetch = globalThis.fetch;
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = () =>
      Promise.resolve(
        new Response(JSON.stringify({ minLength: 8, minCharacterClasses: 2 }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    try {
      await renderPage(() => Promise.resolve());

      expect(await screen.findByText(/At least 8 characters/)).toBeInTheDocument();
      expect(screen.getByLabelText(/new password/i)).toHaveAttribute('minlength', '8');
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it('sets the new password with the token from the link', async () => {
    const resetPassword = vi.fn(() => Promise.resolve());
    const shown = await renderPage(resetPassword);

    await userEvent.type(screen.getByLabelText(/new password/i), 'new-pass-1');
    await userEvent.click(screen.getByRole('button', { name: /save and sign in/i }));

    expect(resetPassword).toHaveBeenCalledWith('the-token', 'new-pass-1');
    await vi.waitFor(() => {
      expect(shown).toEqual(['Password changed — you are signed in.']);
    });
  });

  it('says the link is spent instead of asking again', async () => {
    await renderPage(() =>
      Promise.reject(ApiError.from(400, { code: 'INVALID_EMAIL_TOKEN', message: 'expired' })),
    );

    await userEvent.type(screen.getByLabelText(/new password/i), 'new-pass-1');
    await userEvent.click(screen.getByRole('button', { name: /save and sign in/i }));

    expect(await screen.findByText(/does not work any more/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/new password/i)).not.toBeInTheDocument();
  });

  it('says under the field every rule the password broke', async () => {
    const shown = await renderPage(() =>
      Promise.reject(
        ApiError.from(400, {
          message: 'weak',
          violations: [
            { field: 'newPassword', code: 'PASSWORD_TOO_WEAK' },
            { field: 'newPassword', code: 'PASSWORD_TOO_SHORT' },
          ],
        }),
      ),
    );

    await userEvent.type(screen.getByLabelText(/new password/i), 'aaa');
    await userEvent.click(screen.getByRole('button', { name: /save and sign in/i }));

    const error = await screen.findByRole('alert');
    expect(error).toHaveTextContent(/only one kind of character/);
    expect(error).toHaveTextContent(/too short/);
    expect(shown).toEqual([]);
  });

  it('keeps a failure it cannot name for a toast', async () => {
    const shown = await renderPage(() => Promise.reject(ApiError.from(500, { message: 'down' })));

    await userEvent.type(screen.getByLabelText(/new password/i), 'new-pass-1');
    await userEvent.click(screen.getByRole('button', { name: /save and sign in/i }));

    await vi.waitFor(() => {
      expect(shown).toEqual(['Could not change the password.']);
    });
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
