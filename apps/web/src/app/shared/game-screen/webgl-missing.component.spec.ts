import { signal } from '@angular/core';
import { DialogService } from '@naucto/ui';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { readJson, STORAGE_KEYS, writeJson } from '../../core/storage/local-storage';
import { installSessionStorage } from '../../testing/memory-storage';
import { testProviders } from '../../testing/providers';
import { EditorModeService } from '../editing/editor-mode.service';
import { WebglMissingComponent } from './webgl-missing.component';
import { WebglMissingDialog } from './webgl-missing.dialog';

describe('WebglMissingComponent', () => {
  beforeEach(() => {
    installSessionStorage();
  });

  const show = async (
    inputs: {
      editor?: boolean;
      announce?: boolean;
      gamePage?: string | null;
      brief?: boolean;
    } = {},
    canWrite?: boolean,
  ): Promise<ReturnType<typeof vi.fn>> => {
    const open = vi.fn();
    await render(WebglMissingComponent, {
      inputs: {
        level: 2,
        overlay: false,
        editor: false,
        announce: false,
        gamePage: null,
        brief: false,
        ...inputs,
      },
      providers: [
        ...testProviders(),
        { provide: DialogService, useValue: { open } },
        ...(canWrite === undefined
          ? []
          : [{ provide: EditorModeService, useValue: { canWrite: signal(canWrite) } }]),
      ],
    });
    return open;
  };

  const saying = (editing: boolean): unknown => expect.objectContaining({ data: { editing } });

  it('announces itself the first time in a visit', async () => {
    const open = await show({ announce: true });
    expect(open).toHaveBeenCalledExactlyOnceWith(WebglMissingDialog, saying(false));
    expect(readJson(STORAGE_KEYS.webglAnnounced, false, sessionStorage)).toBe(true);
  });

  it('stays quiet for the rest of the visit', async () => {
    writeJson(STORAGE_KEYS.webglAnnounced, true, sessionStorage);
    const open = await show({ announce: true });
    expect(open).not.toHaveBeenCalled();
  });

  it('opens nothing by itself where the page is not there for a game', async () => {
    const open = await show();
    expect(open).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Help with WebGL2' }));
    expect(open).toHaveBeenCalledExactlyOnceWith(WebglMissingDialog, saying(false));
  });

  it.each([
    [true, true],
    [false, false],
  ])('says what can still be edited only in an editor that writes: %s', async (canWrite, told) => {
    const open = await show({ editor: true, announce: true }, canWrite);
    expect(open).toHaveBeenCalledExactlyOnceWith(WebglMissingDialog, saying(told));
  });

  it("leads to the game's page from a frame that has no room for a dialog", async () => {
    await show({ gamePage: '/play/7' });
    // One under the whole title and one under the short one, of which the stylesheet shows one.
    for (const help of screen.getAllByRole('link', { name: 'Help with WebGL2' })) {
      expect(help).toHaveAttribute('href', '/play/7');
    }
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the text behind Help where the page is read', async () => {
    const open = await show({ brief: true });
    expect(screen.queryByText(/Check your browser's settings/u)).toBeNull();
    expect(open).not.toHaveBeenCalled();
    const [help] = screen.getAllByRole('button', { name: 'Help with WebGL2' });
    await userEvent.click(help!);
    expect(open).toHaveBeenCalledExactlyOnceWith(WebglMissingDialog, saying(false));
  });
});
