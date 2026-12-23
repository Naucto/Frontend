import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { client } from '@naucto/api-client';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { AuthStore } from '../../core/auth/auth.store';
import { testProviders } from '../../testing/providers';
import { DeleteAccountDialog } from './delete-account.dialog';

const realFetch = globalThis.fetch;
let sent: unknown[];

const mount = async (
  recent: boolean,
  answers: { status: number; body?: unknown }[],
): Promise<ReturnType<typeof vi.fn>> => {
  globalThis.fetch = (async (request: Request) => {
    sent.push(await request.json());
    const { status, body } = answers.shift()!;
    return new Response(body === undefined ? null : JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
  const close = vi.fn();
  await render(DeleteAccountDialog, {
    providers: [
      ...testProviders(),
      { provide: AuthStore, useValue: { isAuthenticated: () => true, isRecent: () => recent } },
      { provide: DialogRef, useValue: { close } },
      { provide: DIALOG_DATA, useValue: { hasPassword: true } },
    ],
  });
  return close;
};

const DELETE = { confirmation: 'DELETE', removePublishedGames: false };

describe('DeleteAccountDialog', () => {
  beforeEach(() => {
    sent = [];
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('deletes only once the password is typed, and stays open on a wrong one', async () => {
    const close = await mount(false, [{ status: 401, body: {} }, { status: 204 }]);

    const remove = await screen.findByRole('button', { name: 'Delete' });
    expect(remove).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Password'), 'nope');
    await userEvent.click(remove);
    expect(await screen.findByText('Wrong password.')).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();

    await userEvent.clear(screen.getByLabelText('Password'));
    await userEvent.type(screen.getByLabelText('Password'), 'hunter2');
    await userEvent.click(remove);
    await vi.waitFor(() => {
      expect(close).toHaveBeenCalledWith(true);
    });
    expect(sent).toEqual([
      { ...DELETE, password: 'nope' },
      { ...DELETE, password: 'hunter2' },
    ]);
  });

  it('types no password while the last sign-in is recent, and asks when the server does', async () => {
    const close = await mount(true, [
      {
        status: 403,
        body: { code: 'REAUTHENTICATION_REQUIRED', methods: ['password', 'google'] },
      },
    ]);

    expect(screen.queryByLabelText('Password')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(await screen.findByLabelText('Password')).toBeInTheDocument();
    expect(sent).toEqual([DELETE]);
    expect(close).not.toHaveBeenCalled();
  });
});
