import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { type SignInMethod } from '@naucto/api-client';
import { ToastService } from '@naucto/ui';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { ApiError } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { OAuthError } from '../../core/auth/oauth/oauth-provider';
import { testProviders } from '../../testing/providers';
import { ConfirmYouDialog } from './confirm-you.dialog';

const refused = new ApiError(403, 'no', 'PROOF_REFUSED');
const reauthenticate = vi.fn();
const prove = vi.fn();
const show = vi.fn();

const mount = async (methods: SignInMethod[]): Promise<ReturnType<typeof vi.fn>> => {
  const close = vi.fn();
  await render(ConfirmYouDialog, {
    providers: [
      ...testProviders(),
      { provide: AuthStore, useValue: { reauthenticate } },
      {
        provide: OAuthService,
        useValue: {
          providers: () => [
            { id: 'google', label: 'Elsewhere', mark: { grid: [1, 1], rects: [] } },
            { id: 'github', label: 'Somewhere', mark: { grid: [1, 1], rects: [] } },
          ],
          prove,
        },
      },
      { provide: ToastService, useValue: { show } },
      { provide: DialogRef, useValue: { close } },
      { provide: DIALOG_DATA, useValue: { methods } },
    ],
  });
  return close;
};

describe('ConfirmYouDialog', () => {
  beforeEach(() => {
    reauthenticate.mockReset().mockResolvedValue(undefined);
    prove.mockReset().mockResolvedValue({ google: { code: 'c', codeVerifier: 'v' } });
    show.mockReset();
  });

  it('keeps a wrong password on screen, with the reason under it', async () => {
    reauthenticate.mockRejectedValueOnce(refused);
    const close = await mount(['password', 'google']);

    expect(screen.queryByRole('button', { name: /continue with/i })).toBeNull();
    await userEvent.type(await screen.findByLabelText('Password'), 'nope{Enter}');
    expect(await screen.findByText('Wrong password.')).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveValue('nope');
    expect(close).not.toHaveBeenCalled();

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    expect(close).toHaveBeenCalledWith(true);
  });

  it('says to wait after too many tries, under the password', async () => {
    reauthenticate.mockRejectedValueOnce(new ApiError(429, 'slow down'));
    await mount(['password']);

    await userEvent.type(await screen.findByLabelText('Password'), 'nope{Enter}');
    expect(
      await screen.findByText('Too many tries. Wait a minute and try again.'),
    ).toBeInTheDocument();
    expect(show).not.toHaveBeenCalled();
  });

  it('asks no password of an account that has none', async () => {
    const close = await mount(['google']);

    expect(screen.queryByLabelText('Password')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Continue with Somewhere' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Elsewhere' }));

    expect(reauthenticate).toHaveBeenCalledWith({ google: { code: 'c', codeVerifier: 'v' } });
    expect(close).toHaveBeenCalledWith(true);
  });

  it('says when the account chosen is not the one, and nothing when its window is closed', async () => {
    reauthenticate.mockRejectedValueOnce(refused);
    const close = await mount(['google']);
    const button = await screen.findByRole('button', { name: 'Continue with Elsewhere' });

    await userEvent.click(button);
    expect(show).toHaveBeenCalledWith(
      'That Elsewhere account does not open this Naucto account.',
      'error',
    );

    show.mockClear();
    prove.mockRejectedValueOnce(new OAuthError('popup_closed'));
    await userEvent.click(button);
    expect(button).toBeEnabled();
    expect(show).not.toHaveBeenCalled();
    expect(close).not.toHaveBeenCalled();
  });
});
