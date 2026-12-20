import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { By } from '@angular/platform-browser';
import type { EditableGame, EngineOptions } from '@naucto/engine';
import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { testProviders } from '../../testing/providers';
import type { CodeEditorComponent } from '../code/code-editor.component';
import { RuntimeHostService } from '../game-screen/runtime-host.service';
import { installLayoutStubs } from '../hub/testing';
import { PianoRollComponent } from '../sound/piano-roll.component';
import { SoundPlayer } from '../sound/sound-player';
import {
  MiniEditorComponent,
  type MiniEditorTab,
  type MiniExample,
  type MiniTyping,
} from './mini-editor.component';

const EXAMPLE: MiniExample = {
  lua: 'function _draw()\n  gfx.clear(1)\nend\n',
  assets: {
    sound: {
      instruments: [{ id: 'chirp', name: 'chirp', preset: 'Square lead' }],
      sfx: {
        '0': {
          name: 'chirp',
          bpm: 240,
          stepsPerBeat: 4,
          steps: 16,
          notes: [
            { step: 0, pitch: 'C5', length: 1, instrument: 'chirp' },
            { step: 2, pitch: 'E5', length: 4, instrument: 'chirp' },
          ],
        },
      },
    },
  },
};

@Component({
  selector: 'nc-mini-editor-host',
  imports: [MiniEditorComponent],
  template: `
    <nc-mini-editor
      [example]="example"
      [tabs]="tabs()"
      [open]="open()"
      [autoplay]="false"
      [typing]="typing()" />
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class MiniEditorHarness {
  readonly example = EXAMPLE;
  readonly tabs = signal<readonly MiniEditorTab[]>(['code', 'sound']);
  readonly open = signal<MiniEditorTab | undefined>(undefined);
  readonly typing = signal<readonly MiniTyping[]>([]);
}

const start = async (
  tabs: readonly MiniEditorTab[] = ['code', 'sound'],
  open?: MiniEditorTab,
): Promise<{
  host: MiniEditorHarness;
  widget: MiniEditorComponent;
  detect: () => void;
  roll: () => PianoRollComponent;
}> => {
  installLayoutStubs();
  const { fixture } = await render(MiniEditorHarness, { providers: testProviders() });
  fixture.componentInstance.tabs.set(tabs);
  fixture.componentInstance.open.set(open);
  fixture.detectChanges();
  await fixture.whenStable();
  const widget = fixture.debugElement.query(By.directive(MiniEditorComponent))
    .componentInstance as MiniEditorComponent;
  return {
    host: fixture.componentInstance,
    widget,
    detect: () => {
      fixture.detectChanges();
    },
    roll: () =>
      fixture.debugElement.query(By.directive(PianoRollComponent))
        .componentInstance as PianoRollComponent,
  };
};

const gameOf = (widget: MiniEditorComponent): EditableGame =>
  (widget as unknown as { game: () => EditableGame }).game();

const codeOf = (widget: MiniEditorComponent): string =>
  gameOf(widget).entryFile?.text.toString() ?? '';

describe('MiniEditorComponent', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('shows the tabs the page asks for and opens the one it names', async () => {
    await start(['code', 'sound'], 'sound');
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent.trim())).toEqual(['Code', 'Sound']);
    expect(screen.getByRole('tab', { name: 'Sound' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('application', { name: 'Piano roll' })).toBeInTheDocument();
  });

  it('opens the first tab when the one named is not among them', async () => {
    await start(['code'], 'map');
    expect(screen.getByRole('tab', { name: 'Code' })).toHaveAttribute('aria-selected', 'true');
  });

  it('runs the game without the network', async () => {
    const mount = vi.spyOn(RuntimeHostService.prototype, 'mount').mockReturnValue(null);
    await start(['code']);
    const opts = mount.mock.calls[0]?.[2] as Pick<EngineOptions, 'apis'>;
    expect(Object.keys(opts.apis ?? {})).not.toContain('net');
    expect(Object.keys(opts.apis ?? {})).toEqual(
      expect.arrayContaining(['gfx', 'map', 'input', 'sound', 'sys']),
    );
  });

  it('reloads the game once an edit to the code pauses', async () => {
    const reload = vi.spyOn(RuntimeHostService.prototype, 'reload');
    const { widget } = await start(['code']);
    vi.useFakeTimers();
    const game = gameOf(widget);
    const main = game.entryFile;
    expect(main).toBeDefined();
    game.setFileText(main?.id ?? '', 'function _draw()\n  gfx.clear(2)\nend\n');
    vi.advanceTimersByTime(400);
    expect(reload).toHaveBeenCalledOnce();
  });

  it('builds the example again on Reset', async () => {
    const { widget, detect } = await start(['code']);
    const before = gameOf(widget);
    before.setFileText(before.entryFile?.id ?? '', 'print("changed")');
    expect(codeOf(widget)).toBe('print("changed")');

    await userEvent.click(screen.getByRole('button', { name: 'Reset' }));
    detect();
    expect(gameOf(widget)).not.toBe(before);
    expect(codeOf(widget)).toBe(EXAMPLE.lua);
  });

  describe('typing', () => {
    const TYPING: readonly MiniTyping[] = [
      { find: /gfx\.clear\((\d+)\)/, text: '24' },
      { find: /gfx\.clear\((\d+)\)/, text: '3' },
    ];
    /** From the first sight to the last key of the first change. */
    const FIRST_CHANGE = 1200 + 600 + 230;

    const typed = async (): Promise<Awaited<ReturnType<typeof start>>> => {
      const started = await start(['code']);
      vi.useFakeTimers();
      started.host.typing.set(TYPING);
      started.detect();
      await vi.advanceTimersByTimeAsync(1200 + 600);
      expect(codeOf(started.widget)).toContain('gfx.clear(2)');
      await vi.advanceTimersByTimeAsync(230);
      expect(codeOf(started.widget)).toContain('gfx.clear(24)');
      return started;
    };

    it.each(['pointerdown', 'keydown', 'focusin'])(
      'types its changes a key at a time, and stops for good on a %s in it',
      async (type) => {
        const { widget } = await typed();
        screen.getByRole('tab', { name: 'Code' }).dispatchEvent(new Event(type, { bubbles: true }));
        await vi.advanceTimersByTimeAsync(10_000);
        expect(codeOf(widget)).toContain('gfx.clear(24)');
      },
    );

    it('leaves nothing of its own for the visitor to undo', async () => {
      const { widget } = await typed();
      const editor = (
        widget as unknown as { codeEditor: () => CodeEditorComponent | undefined }
      ).codeEditor();
      const content = document.querySelector('.cm-content');
      const undo = (): void => {
        content?.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }),
        );
      };
      expect(editor?.insert('5')).toBe(true);
      expect(codeOf(widget)).toContain('gfx.clear(245)');
      undo();
      expect(codeOf(widget)).toContain('gfx.clear(24)');
      undo();
      expect(codeOf(widget)).toContain('gfx.clear(24)');
    });

    it('waits while scrolled away and goes on when back', async () => {
      const watchers: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
            watchers.push(callback);
          }
          observe(): void {
            return undefined;
          }
          disconnect(): void {
            return undefined;
          }
        },
      );
      const { host, widget, detect } = await start(['code']);
      const show = (isIntersecting: boolean): void => {
        for (const watch of watchers) {
          watch([{ isIntersecting }]);
        }
        detect();
      };
      vi.useFakeTimers();
      host.typing.set(TYPING);
      detect();
      await vi.advanceTimersByTimeAsync(FIRST_CHANGE);
      expect(codeOf(widget)).toBe(EXAMPLE.lua);

      show(true);
      await vi.advanceTimersByTimeAsync(1000);
      show(false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(codeOf(widget)).toBe(EXAMPLE.lua);

      show(true);
      await vi.advanceTimersByTimeAsync(FIRST_CHANGE);
      expect(codeOf(widget)).toContain('gfx.clear(24)');
    });
  });

  it('plays the note the roll auditions through its player', async () => {
    const preview = vi.spyOn(SoundPlayer.prototype, 'preview').mockImplementation(() => undefined);
    const { widget, roll } = await start(['sound']);
    roll().audition.emit({ instrument: 'chirp', pitch: 72 });
    expect(preview).toHaveBeenCalledWith(gameOf(widget).getInstruments().get('chirp'), 72, 0.3);
  });

  it('keeps an END dragged in when a note is edited after it', async () => {
    const { widget, roll } = await start(['sound']);
    roll().stepsChange.emit(4);
    const cut = gameOf(widget).getSfx().get('0');
    expect(cut?.steps).toBe(4);
    expect(cut?.notes.map((note) => [note.step, note.length])).toEqual([
      [0, 1],
      [2, 2],
    ]);

    const notes = cut?.notes ?? [];
    const [first] = notes;
    expect(first).toBeDefined();
    if (first) {
      roll().notesChange.emit([...notes, { ...first, step: 1 }]);
    }
    expect(gameOf(widget).getSfx().get('0')?.steps).toBe(4);
  });
});
