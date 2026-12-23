import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ToastService } from '@naucto/ui';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { ApiError } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { testProviders } from '../../testing/providers';
import { SensitiveConfirmDialog } from './sensitive-confirm.dialog';

const tooOld = new ApiError(403, 'no', 'REAUTHENTICATION_REQUIRED', { methods: ['google'] });
const reauthenticate = vi.fn();
const change = vi.fn();
const show = vi.fn();
let signedIn: boolean;

const mount = async (hasPassword: boolean, recent = false): Promise<ReturnType<typeof vi.fn>> => {
  const close = vi.fn();
  const { fixture } = await render(SensitiveConfirmDialog, {
    providers: [
      ...testProviders(),
      {
        provide: AuthStore,
        useValue: { reauthenticate, isRecent: () => recent, isAuthenticated: () => signedIn },
      },
      {
        provide: OAuthService,
        useValue: {
          providers: () => [
            { id: 'google', label: 'Elsewhere', mark: { grid: [1, 1], rects: [] } },
          ],
          prove: () => Promise.resolve({ google: { code: 'c', codeVerifier: 'v' } }),
        },
      },
      { provide: ToastService, useValue: { show } },
      { provide: DialogRef, useValue: { close } },
      {
        provide: DIALOG_DATA,
        useValue: {
          title: 'Remove it?',
          message: ['It goes.'],
          confirmLabel: 'Remove',
          failed: 'Could not remove it.',
          hasPassword,
          change,
        },
      },
    ],
  });
  // Closed, the dialog is gone at once, as the real one is.
  close.mockImplementation(() => {
    fixture.destroy();
  });
  return close;
};

describe('SensitiveConfirmDialog', () => {
  beforeEach(() => {
    reauthenticate.mockReset().mockResolvedValue(undefined);
    change.mockReset().mockResolvedValue(true);
    show.mockReset();
    signedIn = true;
  });

  it('changes nothing until the password is the right one', async () => {
    reauthenticate.mockRejectedValueOnce(new ApiError(403, 'no', 'PROOF_REFUSED'));
    const close = await mount(true);

    await userEvent.type(await screen.findByLabelText('Password'), 'nope{Enter}');
    expect(await screen.findByText('Wrong password.')).toBeInTheDocument();
    expect(change).not.toHaveBeenCalled();

    await userEvent.type(screen.getByLabelText('Password'), 'x{Enter}');
    expect(change).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledWith(true);
  });

  it('stays to try again when the change fails, without asking who this is twice', async () => {
    change.mockRejectedValueOnce(new ApiError(502, 'down'));
    const close = await mount(true);

    await userEvent.type(await screen.findByLabelText('Password'), 'right{Enter}');
    expect(show).toHaveBeenCalledWith('Could not remove it.', 'error');
    expect(screen.queryByLabelText('Password')).toBeNull();
    // The field it was typed in is gone, and the focus with it.
    expect(screen.getByRole('button', { name: 'Remove' })).toHaveFocus();

    await userEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(reauthenticate).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledWith(true);
  });

  it('goes on by itself once an outside account said who this is', async () => {
    change.mockRejectedValueOnce(tooOld);
    const close = await mount(false);

    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Elsewhere' }));

    expect(change).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledWith(true);
  });

  it('asks for no password while the last sign-in is recent', async () => {
    await mount(true, true);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));

    expect(reauthenticate).not.toHaveBeenCalled();
    expect(change).toHaveBeenCalledOnce();
  });

  it('proves an outside account once, however many tries the change takes', async () => {
    change.mockRejectedValueOnce(tooOld).mockRejectedValueOnce(new ApiError(502, 'down'));
    const close = await mount(false);

    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Elsewhere' }));
    expect(show).toHaveBeenCalledWith('Could not remove it.', 'error');
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));

    expect(reauthenticate).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledWith(true);
  });

  it('steps aside when the session ended meanwhile', async () => {
    signedIn = false;
    change.mockRejectedValueOnce(new ApiError(401, 'over'));
    const close = await mount(true, true);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));

    expect(close).toHaveBeenCalledWith(false);
    expect(show).not.toHaveBeenCalled();
  });

  it('changes nothing when it was left while the password was checked', async () => {
    let checked: () => void = () => undefined;
    reauthenticate.mockReturnValue(
      new Promise<void>((resolve) => {
        checked = resolve;
      }),
    );
    const close = await mount(true);
    await userEvent.type(await screen.findByLabelText('Password'), 'right{Enter}');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(close).toHaveBeenCalledWith(false);

    checked();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(change).not.toHaveBeenCalled();
  });

  it('cannot be left once the change is on its way', async () => {
    let done: (value: boolean) => void = () => undefined;
    change.mockReturnValue(
      new Promise<boolean>((resolve) => {
        done = resolve;
      }),
    );
    const close = await mount(true, true);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    done(true);
    await vi.waitFor(() => {
      expect(close).toHaveBeenCalledWith(true);
    });
  });

  it('steps aside when the session ended while the password was checked', async () => {
    reauthenticate.mockImplementation(() => {
      signedIn = false;
      return Promise.reject(new ApiError(401, 'over'));
    });
    const close = await mount(true);
    await userEvent.type(await screen.findByLabelText('Password'), 'right{Enter}');

    expect(close).toHaveBeenCalledWith(false);
    expect(change).not.toHaveBeenCalled();
    expect(show).not.toHaveBeenCalled();
  });
});
