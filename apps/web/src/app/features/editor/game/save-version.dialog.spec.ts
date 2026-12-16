import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { client } from '@naucto/api-client';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { testProviders } from '../../../testing/providers';
import type { SessionSaveService } from '../work-session/session-save.service';
import { SaveVersionDialog } from './save-version.dialog';

const realFetch = globalThis.fetch;

/** At the cap with a single autosave, so the next version the server makes room for is a named one. */
const answers: Record<string, unknown> = {
  '/projects/limits': { maxVersions: 3 },
  '/projects/p1/versions': { versions: [{ name: 'save-1', date: '2026-09-11T10:00:00.000Z' }] },
  '/projects/p1/checkpoints': {
    checkpoints: [
      { name: 'v2', date: '2026-09-11T09:00:00.000Z' },
      { name: 'v1', date: '2026-09-11T08:00:00.000Z' },
    ],
  },
};

describe('SaveVersionDialog', () => {
  beforeEach(async () => {
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = async (input: RequestInfo | URL): Promise<Response> => {
      const request = input instanceof Request ? input : new Request(input);
      const body = answers[new URL(request.url).pathname];
      return new Response(JSON.stringify(body ?? {}), {
        status: body === undefined ? 404 : 200,
        headers: { 'content-type': 'application/json' },
      });
    };
    await render(SaveVersionDialog, {
      providers: [
        ...testProviders(),
        { provide: DialogRef, useValue: { close: vi.fn() } },
        {
          provide: DIALOG_DATA,
          useValue: { projectId: 'p1', saves: {} as SessionSaveService },
        },
      ],
    });
    await screen.findByText('3 of 3 versions');
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('names the oldest version as the one a new name lets go', async () => {
    await userEvent.type(screen.getByLabelText('Name'), 'v3');
    expect(screen.getByText(/May make room by letting go of "v1"/)).toBeTruthy();
  });

  // The server lets the oldest named version go before the save writes it again, so the next
  // oldest stays whatever happens.
  it('says nothing goes when the name rewritten is the oldest', async () => {
    await userEvent.type(screen.getByLabelText('Name'), 'v1');
    expect(screen.getByText(/Overwrites the version "v1"/)).toBeTruthy();
    expect(screen.queryByText(/May make room/)).toBeNull();
  });
});
