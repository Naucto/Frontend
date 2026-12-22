import { signal } from '@angular/core';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuthStore } from '../../../core/auth/auth.store';
import { testProviders } from '../../../testing/providers';
import { CommentsComponent } from './comments.component';

const realFetch = globalThis.fetch;

const comment = (number: number): Record<string, unknown> => ({
  id: uuidOf(number),
  content: `Comment ${String(number)}`,
  createdAt: '2026-11-22T10:00:00.000Z',
  projectId: uuidOf(3),
  author: { id: uuidOf(21), username: 'lea' },
  deleted: false,
  replies: [],
});

const field = (): HTMLElement | null => screen.queryByRole('textbox', { name: 'Write a reply…' });

describe('CommentsComponent', () => {
  beforeEach(async () => {
    client.setConfig({
      baseUrl: 'http://localhost:3000',
      fetch: () =>
        Promise.resolve(
          Response.json({ comments: [comment(2), comment(1)], total: 2, page: 1, limit: 20 }),
        ),
    });
    await render(CommentsComponent, {
      inputs: { projectId: uuidOf(3) },
      providers: [
        ...testProviders(),
        {
          provide: AuthStore,
          useValue: {
            isAuthenticated: signal(true),
            userId: signal(uuidOf(1)),
            displayName: signal('alexis'),
            user: signal(null),
            suspension: signal(null),
          },
        },
      ],
    });
  });

  afterEach(() => {
    client.setConfig({ fetch: realFetch });
  });

  it('puts the caret in the reply field, so a space is typed and does not close it', async () => {
    const [first, second] = await screen.findAllByRole('button', { name: 'Reply' });

    await userEvent.click(first!);
    expect(field()).toHaveFocus();
    await userEvent.keyboard('well played');
    expect(field()).toHaveValue('well played');

    await userEvent.click(second!);
    expect(field()).toHaveFocus();
  });

  it('gives the focus back to the button that opened a reply given up', async () => {
    const [, second] = await screen.findAllByRole('button', { name: 'Reply' });

    await userEvent.click(second!);
    await userEvent.keyboard('{Escape}');
    expect(field()).toBeNull();
    expect(second).toHaveFocus();

    await userEvent.keyboard(' ');
    expect(field()).toHaveFocus();
    await userEvent.click(second!);
    expect(field()).toBeNull();
    expect(second).toHaveFocus();
  });
});
