import { ChangeDetectionStrategy, Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';

import { injectAutoRun } from './auto-run';
import type { RuntimeHostService } from './runtime-host.service';

const doc = new Y.Doc();
const files = doc.getMap<Y.Map<unknown>>('files');
const otherFiles = doc.getMap<Y.Map<unknown>>('other');

@Component({
  selector: 'nc-auto-run-host',
  template: '',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class AutoRunHost {
  readonly enabled = signal(false);
  readonly files = signal(files);
  readonly fake = { reload: vi.fn(), play: vi.fn() };
  mounted = true;
  readonly afterReload = vi.fn();

  constructor() {
    injectAutoRun(
      this.files,
      () => (this.mounted ? (this.fake as unknown as RuntimeHostService) : undefined),
      this.enabled,
      this.afterReload,
    );
  }
}

describe('injectAutoRun', () => {
  beforeEach(() => {
    files.clear();
    otherFiles.clear();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const start = (enabled: boolean): AutoRunHost => {
    const fixture = TestBed.createComponent(AutoRunHost);
    fixture.componentInstance.enabled.set(enabled);
    fixture.detectChanges();
    return fixture.componentInstance;
  };

  it('reloads once the typing pauses, and hands the reloaded runtime over', () => {
    const host = start(true);
    files.set('main', new Y.Map());
    vi.advanceTimersByTime(300);
    files.set('main', new Y.Map());
    vi.advanceTimersByTime(399);
    expect(host.fake.reload).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(host.fake.reload).toHaveBeenCalledOnce();
    expect(host.afterReload).toHaveBeenCalledWith(host.fake);
  });

  it('leaves the game alone while switched off', () => {
    const host = start(false);
    const before = vi.getTimerCount();
    files.set('main', new Y.Map());
    expect(vi.getTimerCount()).toBe(before);
    vi.advanceTimersByTime(400);
    expect(host.fake.reload).not.toHaveBeenCalled();
  });

  it('skips a reload when no screen is mounted', () => {
    const host = start(true);
    host.mounted = false;
    files.set('main', new Y.Map());
    vi.advanceTimersByTime(400);
    expect(host.afterReload).not.toHaveBeenCalled();
  });

  it('follows the files it is given when they change', () => {
    const host = start(true);
    host.files.set(otherFiles);
    TestBed.tick();

    files.set('main', new Y.Map());
    vi.advanceTimersByTime(400);
    expect(host.fake.reload).not.toHaveBeenCalled();

    otherFiles.set('main', new Y.Map());
    vi.advanceTimersByTime(400);
    expect(host.fake.reload).toHaveBeenCalledOnce();
  });

  it('plays when switched on, but not on entry', () => {
    const host = start(true);
    expect(host.fake.play).not.toHaveBeenCalled();

    host.enabled.set(false);
    TestBed.tick();
    host.enabled.set(true);
    TestBed.tick();
    expect(host.fake.play).toHaveBeenCalledOnce();
  });

  /**
   * The debounce holds the runtime and through it the document. A keystroke just before the host
   * goes must not leave either alive for the length of the delay.
   */
  it('cancels a pending reload and stops listening when its host is destroyed', () => {
    const fixture = TestBed.createComponent(AutoRunHost);
    fixture.componentInstance.enabled.set(true);
    fixture.detectChanges();
    const before = vi.getTimerCount();

    files.set('main', new Y.Map());
    expect(vi.getTimerCount()).toBe(before + 1);

    fixture.destroy();
    expect(vi.getTimerCount()).toBe(before);
    files.set('main', new Y.Map());
    expect(vi.getTimerCount()).toBe(before);
  });
});
