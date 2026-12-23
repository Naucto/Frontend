import { TestBed } from '@angular/core/testing';
import { type AccountLinkRequiredDto } from '@naucto/api-client';
import { DialogService, ToastService } from '@naucto/ui';
import { fireEvent, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { ApiError } from '../../core/api/api-errors';
import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { holdLimits } from '../../testing/limits';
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

/** The dialog at its step, with the password given and the link on its way. */
const linking = async (
  completePendingLink: () => Promise<void>,
): Promise<ReturnType<typeof vi.fn>> => {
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
  return closed;
};

it('cannot be left by any way while two accounts are being linked', async () => {
  let link: () => void = () => undefined;
  const closed = await linking(
    () =>
      new Promise<void>((resolve) => {
        link = resolve;
      }),
  );
  expect(screen.getByRole('button', { name: 'Back to sign in' })).toBeDisabled();
  expect(screen.getByRole('button', { name: 'Forgot your password?' })).toBeDisabled();
  fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape', keyCode: 27 });
  expect(closed).not.toHaveBeenCalled();

  link();
  expect(await screen.findByRole('heading', { name: 'Elsewhere is linked' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
});

it('lets go of a link that is not answered, and says to try again', async () => {
  const runOut = holdLimits();
  const completePendingLink = vi.fn(() => new Promise<void>(() => undefined));
  await linking(completePendingLink);
  const show = vi.spyOn(TestBed.inject(ToastService), 'show');
  const [, , signal] = completePendingLink.mock.lastCall as unknown as [
    string,
    object,
    AbortSignal,
  ];

  runOut();
  expect(signal.aborted).toBe(true);
  await waitFor(() => {
    expect(show).toHaveBeenCalledWith('Could not check that. Try again in a moment.', 'error');
  });
  expect(screen.getByRole('button', { name: 'Close' })).toBeEnabled();
  expect(screen.getByRole('button', { name: 'Back to sign in' })).toBeEnabled();
  vi.restoreAllMocks();
});
