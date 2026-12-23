import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { client } from '@naucto/api-client';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { AuthStore } from '../../core/auth/auth.store';
import { OAuthService } from '../../core/auth/oauth/oauth.service';
import { holdLimits, neverAnswer } from '../../testing/limits';
import { testProviders } from '../../testing/providers';
import { DeleteAccountDialog } from './delete-account.dialog';

const realFetch = globalThis.fetch;
let sent: unknown[];
const reauthenticate = vi.fn(() => Promise.resolve());
/** What asking for the session again finds, after an answer that was lost. */
let over: boolean;
let survives: boolean;
const refresh = vi.fn(() => {
  over = !survives;
  return Promise.resolve(null);
});

const mount = async (
  recent: boolean,
  answers: { status: number; body?: unknown }[],
  signedIn = true,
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
      {
        provide: AuthStore,
        useValue: {
          isAuthenticated: () => signedIn && !over,
          refresh,
          isRecent: () => recent,
          reauthenticate,
        },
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
    over = false;
    reauthenticate.mockClear();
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

    // The question comes late, so the focus goes to it.
    expect(await screen.findByLabelText('Password')).toHaveFocus();
    expect(sent).toEqual([DELETE]);
    expect(close).not.toHaveBeenCalled();
  });

  describe('after an outside account said who this is', () => {
    const tooOld = {
      status: 403,
      body: { code: 'REAUTHENTICATION_REQUIRED', methods: ['google'] },
    };
    /** The dialog of an account that has no password, up to the proof taken. */
    const proven = async (
      ...answers: Parameters<typeof mount>[1]
    ): Promise<ReturnType<typeof vi.fn>> => {
      const close = await mount(true, [tooOld, ...answers]);
      await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
      const outside = await screen.findByRole('button', { name: 'Continue with Elsewhere' });
      expect(outside).toHaveFocus();
      expect(screen.queryByRole('button', { name: 'Delete' })).toBeNull();
      await userEvent.click(outside);
      expect(await screen.findByRole('button', { name: 'Delete' })).toBeEnabled();
      expect(screen.queryByRole('button', { name: 'Continue with Elsewhere' })).toBeNull();
      return close;
    };

    it('deletes nothing by itself, nor on a stray Enter', async () => {
      const close = await proven({ status: 204 });
      expect(screen.getByRole('button', { name: 'Delete' })).not.toHaveFocus();
      const focused = screen.getByRole('group', { name: 'Delete your account?' });
      expect(focused).toHaveFocus();
      expect(focused).toHaveAccessibleDescription(
        /^This removes your account.*cannot be undone\.$/,
      );
      await userEvent.keyboard('{Enter}');

      expect(sent).toEqual([DELETE]);
      expect(close).not.toHaveBeenCalled();
    });

    it('deletes once, on Delete', async () => {
      const close = await proven();
      let asked = 0;
      let answer: () => void = () => undefined;
      globalThis.fetch = () => {
        asked += 1;
        return new Promise((resolve) => {
          answer = () => {
            resolve(new Response(null, { status: 204 }));
          };
        });
      };
      await userEvent.dblClick(screen.getByRole('button', { name: 'Delete' }));
      expect(asked).toBe(1);

      answer();
      await vi.waitFor(() => {
        expect(close).toHaveBeenCalledWith(true);
      });
    });

    it('is asked once, however many tries the deletion takes', async () => {
      const close = await proven({ status: 502, body: {} }, { status: 204 });
      await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await vi.waitFor(() => {
        expect(sent).toHaveLength(2);
      });
      await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));

      await vi.waitFor(() => {
        expect(close).toHaveBeenCalledWith(true);
      });
      expect(reauthenticate).toHaveBeenCalledOnce();
    });

    it('is asked again when the proof has grown old', async () => {
      const close = await proven(tooOld, { status: 204 });
      await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
      await userEvent.click(await screen.findByRole('button', { name: 'Continue with Elsewhere' }));
      const again = await screen.findByRole('button', { name: 'Delete' });
      expect(sent).toHaveLength(2);
      expect(reauthenticate).toHaveBeenCalledTimes(2);

      await userEvent.click(again);
      await vi.waitFor(() => {
        expect(close).toHaveBeenCalledWith(true);
      });
      expect(sent).toHaveLength(3);
    });
  });

  it('steps aside when the session ended meanwhile', async () => {
    const close = await mount(false, [{ status: 401, body: {} }], false);
    await userEvent.type(await screen.findByLabelText('Password'), 'hunter2');
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));

    await vi.waitFor(() => {
      expect(close).toHaveBeenCalledWith();
    });
    expect(screen.queryByText('Wrong password.')).toBeNull();
  });

  it('cannot be left once the deletion is on its way', async () => {
    const close = await mount(true, []);
    let answer: () => void = () => undefined;
    globalThis.fetch = () =>
      new Promise((resolve) => {
        answer = () => {
          resolve(new Response(null, { status: 204 }));
        };
      });
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));

    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    answer();
    await vi.waitFor(() => {
      expect(close).toHaveBeenCalledWith(true);
    });
  });

  it.each([true, false])(
    'drops the request once it waited long enough, and stays only if the session did: %s',
    async (alive) => {
      survives = alive;
      const runOut = holdLimits();
      const close = await mount(true, []);
      const taken = neverAnswer();
      await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
      await vi.waitFor(() => {
        expect(taken).toHaveLength(1);
      });

      runOut();
      expect(taken[0]?.signal.aborted).toBe(true);
      if (alive) {
        await vi.waitFor(() => {
          expect(screen.getByRole('button', { name: 'Delete' })).toBeEnabled();
        });
        expect(close).not.toHaveBeenCalled();
      } else {
        await vi.waitFor(() => {
          expect(close).toHaveBeenCalledWith();
        });
      }
      vi.restoreAllMocks();
    },
  );
});
