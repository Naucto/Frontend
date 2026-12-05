import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { client } from '@naucto/api-client';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { testProviders } from '../../testing/providers';
import { ChangePasswordDialog } from './change-password.dialog';

const realFetch = globalThis.fetch;
let sent: unknown[];

/** The policy for every GET, and `answer` for the change itself. */
const serve = (answer: { status: number; body: unknown }): void => {
  globalThis.fetch = (async (request: Request) => {
    const isChange = request.method === 'PATCH';
    if (isChange) {
      sent.push(await request.json());
    }
    const { status, body } = isChange
      ? answer
      : { status: 200, body: { minLength: 8, minCharacterClasses: 2 } };
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
};

const mount = async (hasPassword: boolean): Promise<{ close: ReturnType<typeof vi.fn> }> => {
  const close = vi.fn();
  await render(ChangePasswordDialog, {
    providers: [
      ...testProviders(),
      { provide: DialogRef, useValue: { close } },
      { provide: DIALOG_DATA, useValue: { hasPassword } },
    ],
  });
  return { close };
};

describe('ChangePasswordDialog', () => {
  beforeEach(() => {
    sent = [];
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
});
