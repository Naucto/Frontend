import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { uuidOf } from '@naucto/api-client/testing';
import { render, screen } from '@testing-library/angular';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { testProviders } from '../../../testing/providers';
import { BlockedInsideDialog } from './blocked-inside.dialog';
import { CollaboratorRemoval } from './collaborator-removal.service';

const GAME = uuidOf(7);
const MOSS = { id: uuidOf(21), username: 'moss', nickname: 'Moss' };
const VEX = { id: uuidOf(22), username: 'vex', nickname: 'Vex' };
const MAX = { id: uuidOf(23), username: 'max', nickname: 'Max' };

describe('BlockedInsideDialog', () => {
  const close = vi.fn();
  const remove = vi.fn();

  const mount = async (people = [MOSS], mine = false): Promise<HTMLElement> => {
    const { container } = await render(BlockedInsideDialog, {
      providers: [
        ...testProviders([{ path: '**', children: [] }]),
        { provide: DialogRef, useValue: { close } },
        { provide: CollaboratorRemoval, useValue: { remove } },
        { provide: DIALOG_DATA, useValue: { title: 'Who is in', projectId: GAME, people, mine } },
      ],
    });
    return container;
  };
  /** As it reads: the space a link's box drops around its words is not on screen. */
  const sentence = (container: HTMLElement): string =>
    container
      .querySelector('p')
      ?.textContent.replace(/\s+/g, ' ')
      .replace(/ (?=[.,])/g, '')
      .trim() ?? '';

  beforeEach(() => {
    close.mockReset();
    remove.mockReset().mockResolvedValue(true);
  });

  it.each([
    [[MOSS], 'You blocked Moss. If'],
    [[MOSS, VEX], 'You blocked Moss and Vex. If'],
    [[MOSS, VEX, MAX], 'You blocked Moss, Vex and Max. If'],
  ])('names everybody in one sentence, each a link to their profile (%#)', async (people, said) => {
    const container = await mount(people);
    expect(sentence(container)).toBe(
      `${said} you go in, they will see that you are here and what you work on.`,
    );
    expect(screen.getAllByRole('link').map((link) => link.getAttribute('href'))).toEqual(
      people.map(({ username }) => `/u/${username}`),
    );
    expect(screen.queryByRole('button', { name: /^Remove/ })).toBeNull();
  });

  it('closes on the way to a profile, and stays when it opens in another tab', async () => {
    await mount();
    const link = screen.getByRole('link', { name: 'Moss' });
    link.addEventListener('click', (event) => {
      event.preventDefault();
    });
    link.dispatchEvent(new MouseEvent('click', { ctrlKey: true, cancelable: true }));
    expect(close).not.toHaveBeenCalled();
    link.dispatchEvent(new MouseEvent('click', { cancelable: true }));
    expect(close).toHaveBeenCalledExactlyOnceWith('away');
  });

  it('removes one at a time, moves the focus on, and goes in after the last', async () => {
    await mount([MOSS, VEX], true);
    screen.getByRole('button', { name: 'Remove Moss' }).click();
    screen.getByRole('button', { name: 'Remove Vex' }).click();
    await vi.waitFor(() => {
      expect(screen.queryByRole('button', { name: 'Remove Moss' })).toBeNull();
    });
    expect(remove.mock.calls).toEqual([[GAME, { id: MOSS.id, name: 'Moss' }]]);
    expect(screen.getByRole('button', { name: 'Remove Vex' })).toHaveFocus();
    expect(close).not.toHaveBeenCalled();

    screen.getByRole('button', { name: 'Remove Vex' }).click();
    await vi.waitFor(() => {
      expect(close).toHaveBeenCalledExactlyOnceWith('open');
    });
  });

  it('keeps somebody who could not be removed', async () => {
    remove.mockResolvedValue(false);
    await mount([MOSS], true);
    screen.getByRole('button', { name: 'Remove Moss' }).click();
    await vi.waitFor(() => {
      expect(remove).toHaveBeenCalled();
    });
    expect(screen.getByRole('button', { name: 'Remove Moss' })).toBeInTheDocument();
    expect(close).not.toHaveBeenCalled();
  });
});
