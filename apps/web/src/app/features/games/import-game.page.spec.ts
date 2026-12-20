import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { client } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { EditableGame, KEYS } from '@naucto/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { testProviders } from '../../testing/providers';
import ImportGamePage from './import-game.page';

const realFetch = globalThis.fetch;

/** A game as the GAME tab exports it. */
function exported(): File {
  const doc = new Y.Doc();
  const game = new EditableGame(doc);
  game.seedDefaults();
  game.destroy();
  doc.getText(KEYS.projectName).insert(0, 'Space Blaster 2');
  return new File([Y.encodeStateAsUpdate(doc) as BlobPart], 'blaster.ncto');
}

interface Page {
  importFile(file: File): Promise<void>;
  failure(): string | null;
  step(): string;
}

describe('ImportGamePage', () => {
  let imports = 0;

  beforeEach(() => {
    imports = 0;
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
    globalThis.fetch = async (input: RequestInfo | URL) => {
      const url = input instanceof Request ? input.url : String(input);
      if (url.endsWith('/projects/limits')) {
        return Response.json({ maxContentBytes: 1258291, maxBlobBytes: 16777216, maxVersions: 24 });
      }
      if (url.endsWith('/projects/import')) {
        imports++;
        return Response.json({ id: uuidOf(9), name: 'Space Blaster 2' }, { status: 201 });
      }
      return new Response('{}', { status: 404 });
    };
    TestBed.configureTestingModule({ providers: testProviders() });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  it('counts a draft the server made as imported, even when the editor then fails to open', async () => {
    const router = TestBed.inject(Router);
    const opening = new Error('The editor could not be loaded');
    vi.spyOn(router, 'navigate').mockImplementation(async (commands) =>
      (commands as unknown[])[0] === '/edit' ? Promise.reject(opening) : true,
    );
    const page = TestBed.createComponent(ImportGamePage).componentInstance as unknown as Page;

    await expect(page.importFile(exported())).rejects.toBe(opening);

    expect(imports).toBe(1);
    expect(page.failure()).toBeNull();
    expect(page.step()).toBe('opening');
  });
});
