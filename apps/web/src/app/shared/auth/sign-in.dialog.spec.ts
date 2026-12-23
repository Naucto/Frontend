import { TestBed } from '@angular/core/testing';
import { type AccountLinkRequiredDto } from '@naucto/api-client';
import { DialogService } from '@naucto/ui';
import { fireEvent, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { ApiError } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { testProviders } from '../../testing/providers';
import { SignInDialogComponent } from './sign-in.dialog';

const outside = {
  id: 'microsoft',
  label: 'Elsewhere',
  mark: { grid: [1, 1], rects: [] },
};
const asked: Partial<AccountLinkRequiredDto> = {
  code: 'ACCOUNT_LINK_REQUIRED',
  provider: 'microsoft',
  email: 'lena@naucto.test',
  methods: ['password'],
  pendingLink: 'waiting',
};

it('cannot be left by any way while two accounts are being linked', async () => {
  let link: () => void = () => undefined;
  const completePendingLink = vi.fn(
    () =>
      new Promise<void>((resolve) => {
        link = resolve;
      }),
  );
  TestBed.configureTestingModule({
    providers: [
      ...testProviders(),
      { provide: AuthStore, useValue: { completePendingLink } },
      {
        provide: OAuthService,
        useValue: {
          providers: () => [outside],
          provider: () => outside,
          isConfigured: () => true,
          takeRefusal: () => null,
          start: () => Promise.reject(new ApiError(409, 'no', 'ACCOUNT_LINK_REQUIRED', asked)),
        },
      },
    ],
  });
  const closed = vi.fn();
  TestBed.inject(DialogService).open(SignInDialogComponent).closed.subscribe(closed);
  await userEvent.click(await screen.findByRole('button', { name: 'Elsewhere' }));
  await userEvent.type(await screen.findByLabelText('Password'), 'right{Enter}');

  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
  });
  expect(screen.getByRole('button', { name: 'Back to sign in' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Forgot your password?' })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', keyCode: 27 });
  expect(closed).not.toHaveBeenCalled();

  link();
  expect(await screen.findByRole('heading', { name: 'Elsewhere is linked' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
});
