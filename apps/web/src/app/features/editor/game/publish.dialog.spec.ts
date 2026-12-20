import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { signal } from '@angular/core';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { EditableGame, GAME_SIZE_CEILING } from '@naucto/engine';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { testProviders } from '../../../testing/providers';
import { PublishDialogComponent } from './publish.dialog';

const realFetch = globalThis.fetch;
const GAME = uuidOf(50);
const STORED_CAP = 4 * 1024 * 1024;
const STORED_NOTICE = /grown too large for the server to publish/;

/** A game whose code holds `codeBytes`, the rest of it left as a new game has it. */
function gameOf(codeBytes: number): EditableGame {
  const game = new EditableGame(new Y.Doc());
  game.seedDefaults();
  game.addFile('padding', 'x'.repeat(codeBytes));
  return game;
}

/** Answers the limits with `maxContentBytes` and a publish with `publish`. */
function serve(maxContentBytes: number, publish: () => Response): void {
  globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith('/projects/limits')) {
      return Response.json({ maxContentBytes, maxBlobBytes: 16 * 1024 * 1024, maxVersions: 24 });
    }
    if (url.endsWith(`/projects/${GAME}/publish`)) {
      return publish();
    }
    return new Response('{}', { status: 404 });
  };
}

const mount = async (game: EditableGame): Promise<void> => {
  await render(PublishDialogComponent, {
    providers: [
      ...testProviders(),
      { provide: DialogRef, useValue: { close: vi.fn() } },
      {
        provide: DIALOG_DATA,
        useValue: {
          session: { id: GAME, game, project: signal({ publishedAt: null }) },
          saves: { save: vi.fn(async () => true), refreshProject: vi.fn(async () => undefined) },
        },
      },
    ],
  });
};

const publishButton = (): HTMLElement => screen.getByRole('button', { name: 'Publish' });

describe('PublishDialogComponent', () => {
  beforeEach(() => {
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('measures what the game holds against its ceiling, not the stored document', async () => {
    serve(STORED_CAP, () => Response.json({}));
    await mount(gameOf(500 * 1024));

    expect(await screen.findByText(/^\s*\d+ KB of 1\.00 MB\s*$/)).toBeInTheDocument();
    expect(screen.queryByText(/Over by/)).toBeNull();
    expect(screen.queryByText(STORED_NOTICE)).toBeNull();
    expect(publishButton()).toBeEnabled();
  });

  it('blocks a game that holds more than its ceiling, saying by how much', async () => {
    serve(STORED_CAP, () => Response.json({}));
    await mount(gameOf(GAME_SIZE_CEILING + 100 * 1024));

    expect(await screen.findByText(/Over by 1\d\d KB, so publishing is blocked/)).toBeVisible();
    expect(screen.queryByText(STORED_NOTICE)).toBeNull();
    expect(publishButton()).toBeDisabled();
  });

  it('blocks a game within its ceiling whose stored document is past the server cap', async () => {
    serve(1024, () => Response.json({}));
    await mount(gameOf(10 * 1024));

    expect(await screen.findByText(STORED_NOTICE)).toBeVisible();
    expect(screen.queryByText(/Over by/)).toBeNull();
    expect(publishButton()).toBeDisabled();
  });

  it('says the same when the server refuses the publish as too large', async () => {
    serve(STORED_CAP, () =>
      Response.json(
        {
          statusCode: 413,
          error: 'Payload Too Large',
          code: 'PROJECT_TOO_LARGE',
          message: 'Project content is 4200000 bytes, above the 4194304 bytes limit',
          contentBytes: 4_200_000,
          maxContentBytes: STORED_CAP,
        },
        { status: 413 },
      ),
    );
    await mount(gameOf(10 * 1024));
    await screen.findByText(/KB of 1\.00 MB/);

    await userEvent.click(publishButton());

    expect(await screen.findByText(STORED_NOTICE)).toBeVisible();
    expect(screen.queryByText(/Project content is/)).toBeNull();
    expect(publishButton()).toBeDisabled();
  });
});
