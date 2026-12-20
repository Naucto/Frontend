import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import type { EngineState } from '@naucto/engine';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { installMemoryStorage } from '../../../testing/memory-storage';
import { testProviders } from '../../../testing/providers';
import { EditorRuntimeService } from '../state/editor-runtime.service';
import { EditorUiStore } from '../state/editor-ui.store';
import { WorkSessionService } from '../work-session/work-session.service';
import { ConsoleColumnComponent } from './console-column.component';

/** Stands in for the game screen: what is at stake is what the column asks of its runtime. */
@Component({
  selector: 'nc-fake-screen',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class FakeScreen {
  private readonly state = signal<EngineState>('halted');
  readonly runtime = {
    state: this.state,
    errorCount: signal(0),
    reload: vi.fn(() => {
      this.state.set('running');
    }),
    pause: vi.fn(() => {
      this.state.set('paused');
    }),
    resume: vi.fn(() => {
      this.state.set('running');
    }),
    play: vi.fn(),
  };
}

describe('ConsoleColumnComponent', () => {
  const codeFiles = new Y.Doc().getMap<unknown>('codeFiles');

  beforeEach(() => {
    installMemoryStorage();
    codeFiles.clear();
    vi.useFakeTimers();
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ConsoleColumnComponent],
      providers: [
        ...testProviders(),
        EditorRuntimeService,
        EditorUiStore,
        { provide: WorkSessionService, useValue: { game: { codeFiles }, doc: new Y.Doc() } },
      ],
    });
    TestBed.overrideComponent(ConsoleColumnComponent, {
      set: { template: '<nc-fake-screen #screen />', imports: [FakeScreen] },
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  /**
   * A halted game reloaded by auto-run starts running again. Behind a hidden screen nobody would
   * see it, so the column pauses it, and resumes it once the screen is back.
   */
  it('pauses a game auto-run revived while the screen is hidden, and resumes it when shown', () => {
    const ui = TestBed.inject(EditorUiStore);
    ui.setAutoRun(true);
    ui.setTab('art');
    const fixture = TestBed.createComponent(ConsoleColumnComponent);
    fixture.detectChanges();
    const runtime = fixture.debugElement
      .query(By.directive(FakeScreen))
      .injector.get(FakeScreen).runtime;

    codeFiles.set('main', 'print(1)');
    vi.advanceTimersByTime(400);
    expect(runtime.reload).toHaveBeenCalledOnce();
    expect(runtime.pause).toHaveBeenCalledOnce();
    expect(runtime.state()).toBe('paused');

    ui.setTab('code');
    fixture.detectChanges();
    expect(runtime.resume).toHaveBeenCalledOnce();
    expect(runtime.state()).toBe('running');
  });
});
