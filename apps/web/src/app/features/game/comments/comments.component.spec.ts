import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { render, screen, waitFor } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { AuthStore } from '../../../core/auth/auth.store';
import { PeopleReload } from '../../../shared/friends/people-reload.service';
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
  let posted: string[] = [];
  /** What the server holds, a page of it at a time. */
  let held: Record<string, unknown>[] = [];

  beforeEach(async () => {
    posted = [];
    held = [comment(2), comment(1)];
    client.setConfig({
      baseUrl: 'http://localhost:3000',
      fetch: (request) => {
        const asked = new Request(request);
        if (asked.method === 'POST') {
          posted.push(new URL(asked.url).pathname);
          return Promise.resolve(Response.json(comment(4), { status: 201 }));
        }
        const page = Number(new URL(asked.url).searchParams.get('page'));
        return Promise.resolve(
          Response.json({
            comments: held.slice((page - 1) * 20, page * 20),
            total: held.length,
            page,
            limit: 20,
          }),
        );
      },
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

  it('leaves a kept draft unsent while the Enter that opened the field is still held', async () => {
    const [first, second] = await screen.findAllByRole('button', { name: 'Reply' });
    await userEvent.click(first!);
    await userEvent.keyboard('hello{Escape}');
    second!.focus();

    await userEvent.keyboard('{Enter>4/}');
    expect(field()).toHaveValue('hello');
    expect(posted).toEqual([]);

    await userEvent.keyboard('{Enter}');
    await waitFor(() => {
      expect(posted).toEqual([`/projects/${uuidOf(3)}/comments/${uuidOf(1)}/reply`]);
    });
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

  it('reads the pages already open again once somebody was blocked, and keeps them open', async () => {
    held = Array.from({ length: 45 }, (_, i) => comment(145 - i));
    await TestBed.inject(PeopleReload).reload();
    await userEvent.click(await screen.findByRole('button', { name: 'Load more comments' }));
    await screen.findByText('Comment 106');

    held = held.filter(({ content }) => content !== 'Comment 140');
    await TestBed.inject(PeopleReload).reload();
    await waitFor(() => {
      expect(screen.queryByText('Comment 140')).toBeNull();
    });
    // One less above, so one more came up from the third page: none of the others is lost.
    expect(screen.getAllByText(/^Comment /).map((text) => text.textContent)).toEqual(
      held.slice(0, 40).map(({ content }) => content),
    );
    expect(screen.getByText('44')).toBeTruthy();
  });

  it('gives the dots to what others wrote, and to nothing gone or of the reader', async () => {
    const written = (number: number, over: Record<string, unknown>): Record<string, unknown> => ({
      ...comment(number),
      ...over,
    });
    held = [
      written(9, { author: { id: uuidOf(22), username: 'moss' } }),
      written(8, { author: { id: uuidOf(1), username: 'alexis' } }),
      written(7, { author: { id: uuidOf(23), username: 'gone' }, deleted: true, content: '' }),
      written(6, {
        author: { id: uuidOf(1), username: 'alexis' },
        replies: [written(5, { author: { id: uuidOf(24), username: 'wren' } })],
      }),
    ];
    await TestBed.inject(PeopleReload).reload();

    const dots = await screen.findAllByRole('button', { name: /^More about/ });
    expect(dots.map((button) => button.ariaLabel)).toEqual(['More about moss', 'More about wren']);
  });
});
