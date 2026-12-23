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

const mount = async (hasPassword: boolean, recent = false): Promise<ReturnType<typeof vi.fn>> => {
  const close = vi.fn();
  await render(SensitiveConfirmDialog, {
    providers: [
      ...testProviders(),
      { provide: AuthStore, useValue: { reauthenticate, isRecent: () => recent } },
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
  return close;
};

describe('SensitiveConfirmDialog', () => {
  beforeEach(() => {
    for (const mock of [reauthenticate, change, show]) {
      mock.mockReset().mockResolvedValue(undefined);
    }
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
});
