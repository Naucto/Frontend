import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { render, screen, within } from '@testing-library/angular';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Collaborator } from '../../../shared/editing/presence';
import { testProviders } from '../../../testing/providers';
import { ShareDialogComponent } from './share.dialog';

const realFetch = globalThis.fetch;

const CREATOR = { id: uuidOf(1), username: 'alexis' };
const PEOPLE = [
  CREATOR,
  { id: uuidOf(2), username: 'theodore' },
  { id: uuidOf(3), username: 'guillaume' },
];

function editor(userId: string, clientId: number, tab?: string): Collaborator {
  return {
    clientId,
    userId,
    name: '',
    colour: 'blush',
    view: tab ? { tab } : undefined,
    isSelf: false,
  };
}

const mount = async (me: string, room: Collaborator[]): Promise<void> => {
  await render(ShareDialogComponent, {
    providers: [
      ...testProviders(),
      { provide: DialogRef, useValue: { close: vi.fn() } },
      {
        provide: DIALOG_DATA,
        useValue: {
          session: {
            id: uuidOf(50),
            myUserId: me,
            project: signal({ creator: CREATOR, collaborators: PEOPLE }),
          },
          saves: {},
          presence: { collaborators: signal(room) },
        },
      },
    ],
  });
};

const rowOf = (name: string): HTMLElement => screen.getByText(name).closest('nc-setting-row')!;

describe('ShareDialogComponent', () => {
  beforeEach(() => {
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = async (): Promise<Response> => new Response('{}', { status: 404 });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('lists each collaborator with the tab they are on, the creator marked', async () => {
    await mount(CREATOR.id, [editor(uuidOf(2), 7, 'art'), editor(uuidOf(3), 8)]);

    expect(screen.getByText('Collaborators')).toBeInTheDocument();
    expect(within(rowOf('alexis')).getByText('CREATOR')).toBeInTheDocument();
    expect(within(rowOf('theodore')).getByText('Art')).toBeInTheDocument();
    // An editor that has not said where it is yet is named by no tab.
    expect(rowOf('guillaume').querySelector('nc-presence-tag')).toBeNull();
    expect(
      within(rowOf('guillaume')).getByRole('button', { name: 'Remove guillaume' }),
    ).toBeInTheDocument();
    expect(within(rowOf('alexis')).queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.getByRole('combobox')).toBeInTheDocument();
  });

  it('shows a collaborator who is not the creator the list alone', async () => {
    await mount(uuidOf(2), []);

    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(
      screen.getByText('Only the creator can add or remove collaborators.'),
    ).toBeInTheDocument();
  });
});
