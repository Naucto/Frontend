import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { client } from '@naucto/api-client';
import { ToastService } from '@naucto/ui';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { holdLimits, neverAnswer } from '../../testing/limits';
import { testProviders } from '../../testing/providers';
import { ChangePasswordDialog } from './change-password.dialog';

const realFetch = globalThis.fetch;
let sent: unknown[];
/** What asking for the session again finds, after an answer that was lost. */
let survives: boolean;
const authenticated = signal(true);
const refresh = vi.fn(() => {
  authenticated.set(survives);
  return Promise.resolve(null);
});
const reauthenticate = vi.fn(() => Promise.resolve());
const takeSession = vi.fn();
const outside = {
  providers: () => [{ id: 'google', label: 'Elsewhere', mark: { grid: [1, 1], rects: [] } }],
  prove: () => Promise.resolve({ google: { code: 'c', codeVerifier: 'v' } }),
};

/** The policy for every GET, and `answers` in turn for the change itself, the last one for good. */
const serve = (...answers: { status: number; body: unknown }[]): void => {
  globalThis.fetch = (async (request: Request) => {
    const isChange = request.method === 'PATCH';
    if (isChange) {
      sent.push(await request.json());
    }
    const { status, body } = isChange
      ? answers.length > 1
        ? answers.shift()!
        : answers[0]!
      : { status: 200, body: { minLength: 8, minCharacterClasses: 2 } };
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
};

/** `signedIn` false stands for a session whose refresh failed while the change was in flight. */
const mount = async (
  hasPassword: boolean,
  signedIn = true,
  recent = false,
): Promise<{ close: ReturnType<typeof vi.fn> }> => {
  const close = vi.fn();
  authenticated.set(signedIn);
  await render(ChangePasswordDialog, {
    providers: [
      ...testProviders(),
      {
        provide: AuthStore,
        useValue: {
          isAuthenticated: authenticated,
          refresh,
          isRecent: () => recent,
          reauthenticate,
          takeSession,
        },
      },
      { provide: OAuthService, useValue: outside },
      { provide: DialogRef, useValue: { close } },
      { provide: DIALOG_DATA, useValue: { hasPassword } },
    ],
  });
  return { close };
};

describe('ChangePasswordDialog', () => {
  beforeEach(() => {
    sent = [];
    takeSession.mockClear();
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('sends both passwords and closes once the server took them', async () => {
    serve({ status: 200, body: { success: true } });
    const { close } = await mount(true);

    const change = await screen.findByRole('button', { name: 'Change password' });
    expect(change).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Current password'), 'hunter2hunter');
    await userEvent.type(screen.getByLabelText('New password'), 'correcthorse42');
    expect(await screen.findByText(/At least 8 characters/)).toBeInTheDocument();
    await userEvent.click(change);

    expect(sent).toEqual([{ currentPassword: 'hunter2hunter', newPassword: 'correcthorse42' }]);
    expect(close).toHaveBeenCalledWith(true);
  });

  it('keeps renewals waiting until the session of the new password is there', async () => {
    const request = vi.fn((_name: string, _options: LockOptions, run: () => unknown) => run());
    Object.defineProperty(navigator, 'locks', { value: { request }, configurable: true });
    serve({ status: 200, body: { success: true } });
    const { close } = await mount(true);
    await userEvent.type(await screen.findByLabelText('Current password'), 'hunter2hunter');
    await userEvent.type(screen.getByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(close).toHaveBeenCalledWith(true);
    expect(request).toHaveBeenCalledOnce();
    Reflect.deleteProperty(navigator, 'locks');
  });

  it('says under the field that the current password is wrong, and stays open', async () => {
    serve({ status: 401, body: { statusCode: 401, message: 'Current password is incorrect' } });
    const { close } = await mount(true);

    await userEvent.type(await screen.findByLabelText('Current password'), 'nope');
    await userEvent.type(screen.getByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(await screen.findByText('That is not your current password.')).toBeInTheDocument();
    expect(screen.getByLabelText('Current password')).toHaveValue('nope');
    expect(close).not.toHaveBeenCalled();
  });

  it('puts what the server refused about the new password under that field', async () => {
    serve({
      status: 400,
      body: {
        statusCode: 400,
        message: ['weak'],
        violations: [{ field: 'newPassword', code: 'PASSWORD_TOO_WEAK' }],
      },
    });
    await mount(true);

    await userEvent.type(await screen.findByLabelText('Current password'), 'hunter2hunter');
    await userEvent.type(screen.getByLabelText('New password'), 'aaaaaaaaaa');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(
      await screen.findByText(/That password uses only one kind of character/),
    ).toBeInTheDocument();
  });

  it('asks an account without a password for the new one alone', async () => {
    serve({ status: 200, body: { success: true } });
    const { close } = await mount(false);

    expect(await screen.findByRole('heading', { name: 'Set a password' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Current password')).toBeNull();
    await userEvent.type(screen.getByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }));

    expect(sent).toEqual([{ newPassword: 'correcthorse42' }]);
    expect(close).toHaveBeenCalledWith(true);
  });

  it('goes on with the session the change opened, the one it was asked from being over', async () => {
    const session = { access_token: 'next', recent_for: 900 };
    serve({ status: 200, body: session });
    const { close } = await mount(true, true, true);

    await userEvent.type(await screen.findByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(takeSession).toHaveBeenCalledWith(session);
    expect(close).toHaveBeenCalledWith(true);
  });

  it('keeps its session when the backend opens none', async () => {
    serve({ status: 200, body: { success: true } });
    const { close } = await mount(true, true, true);

    await userEvent.type(await screen.findByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(close).toHaveBeenCalledWith(true);
    expect(takeSession).not.toHaveBeenCalled();
  });

  it('does not ask for the current password while the last sign-in is recent', async () => {
    serve({ status: 200, body: { success: true } });
    const { close } = await mount(true, true, true);

    await userEvent.type(await screen.findByLabelText('New password'), 'correcthorse42');
    expect(screen.queryByLabelText('Current password')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(sent).toEqual([{ newPassword: 'correcthorse42' }]);
    expect(close).toHaveBeenCalledWith(true);
  });

  it('sets a first password once an outside account said who this is, as it was typed', async () => {
    serve(
      { status: 403, body: { code: 'REAUTHENTICATION_REQUIRED', methods: ['google'] } },
      { status: 200, body: { success: true } },
    );
    const { close } = await mount(false);

    await userEvent.type(await screen.findByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Continue with Elsewhere' }));

    await vi.waitFor(() => {
      expect(close).toHaveBeenCalledWith(true);
    });
    expect(reauthenticate).toHaveBeenCalledWith({ google: { code: 'c', codeVerifier: 'v' } });
    expect(sent).toEqual([{ newPassword: 'correcthorse42' }, { newPassword: 'correcthorse42' }]);
  });

  it('leaves a lapsed session to the sign-in prompt instead of calling the password wrong', async () => {
    serve({ status: 401, body: { statusCode: 401, message: 'Unauthorized' } });
    const { close } = await mount(true, false);

    await userEvent.type(await screen.findByLabelText('Current password'), 'hunter2hunter');
    await userEvent.type(screen.getByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    await vi.waitFor(() => {
      expect(close).toHaveBeenCalledWith();
    });
    expect(screen.queryByText('That is not your current password.')).toBeNull();
  });

  it('leaves a lapsed session to the sign-in prompt when setting a first password', async () => {
    serve({ status: 401, body: { statusCode: 401, message: 'Unauthorized' } });
    const { close } = await mount(false, false);

    await userEvent.type(await screen.findByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }));

    await vi.waitFor(() => {
      expect(close).toHaveBeenCalledWith();
    });
  });

  it('says the change failed when a first password is refused on a live session', async () => {
    serve({ status: 401, body: { statusCode: 401, message: 'Unauthorized' } });
    const { close } = await mount(false);
    const show = vi.spyOn(TestBed.inject(ToastService), 'show');

    await userEvent.type(await screen.findByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Set password' }));

    await vi.waitFor(() => {
      expect(show).toHaveBeenCalledWith(
        'Could not change the password. Try again in a moment.',
        'error',
      );
    });
    expect(close).not.toHaveBeenCalled();
  });

  it('cannot be left once the change is on its way', async () => {
    const { close } = await mount(true, true, true);
    let answer: () => void = () => undefined;
    globalThis.fetch = () =>
      new Promise((resolve) => {
        answer = () => {
          resolve(new Response('{}', { headers: { 'content-type': 'application/json' } }));
        };
      });
    await userEvent.type(await screen.findByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    answer();
    await vi.waitFor(() => {
      expect(close).toHaveBeenCalledWith(true);
    });
  });

  it.each([
    [true, 'stays, to be tried again, when the change was not made'],
    [false, 'steps aside for the sign-in prompt when the session went with the change'],
  ])('with its answer lost and the session alive: %s, %s', async (alive) => {
    survives = alive;
    const { close } = await mount(true, true, true);
    const show = vi.spyOn(TestBed.inject(ToastService), 'show');
    globalThis.fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    await userEvent.type(await screen.findByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));

    if (alive) {
      await vi.waitFor(() => {
        expect(show).toHaveBeenCalledWith(
          'Could not change the password. Try again in a moment.',
          'error',
        );
      });
      expect(close).not.toHaveBeenCalled();
      expect(screen.getByLabelText('New password')).toHaveValue('correcthorse42');
    } else {
      await vi.waitFor(() => {
        expect(close).toHaveBeenCalledWith();
      });
      expect(show).not.toHaveBeenCalled();
    }
  });

  it('drops the request once it waited long enough', async () => {
    survives = true;
    const runOut = holdLimits();
    await mount(true, true, true);
    const taken = neverAnswer();
    await userEvent.type(await screen.findByLabelText('New password'), 'correcthorse42');
    await userEvent.click(screen.getByRole('button', { name: 'Change password' }));
    await vi.waitFor(() => {
      expect(taken).toHaveLength(1);
    });
    expect(taken[0]?.signal.aborted).toBe(false);

    runOut();
    expect(taken[0]?.signal.aborted).toBe(true);
    await vi.waitFor(() => {
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeEnabled();
    });
    vi.restoreAllMocks();
  });
});
