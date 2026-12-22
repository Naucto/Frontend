import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import type { ConsoleEntry } from '@naucto/engine';
import { render, screen } from '@testing-library/angular';
import { describe, expect, it } from 'vitest';

import { testProviders } from '../../testing/providers';
import { ConsoleLinesComponent } from './console-lines.component';
import { RuntimeHostService } from './runtime-host.service';

const entry = (id: number, level: ConsoleEntry['level'], text: string, time = 0): ConsoleEntry => ({
  id,
  level,
  text,
  frame: 0,
  time,
});

@Component({
  selector: 'nc-console-lines-host',
  imports: [ConsoleLinesComponent],
  providers: [RuntimeHostService],
  template: '<nc-console-lines [runtime]="own" [limit]="limit()" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class ConsoleLinesHarness {
  readonly own = inject(RuntimeHostService);
  readonly limit = signal<number | undefined>(undefined);
}

const renderLines = async (lines: ConsoleEntry[], limit?: number): Promise<RuntimeHostService> => {
  const { fixture } = await render(ConsoleLinesHarness, { providers: testProviders() });
  const { own } = fixture.componentInstance;
  fixture.componentInstance.limit.set(limit);
  own.lines.set(lines);
  fixture.detectChanges();
  return own;
};

@Component({
  selector: 'nc-console-lines-players',
  imports: [ConsoleLinesComponent],
  template: '<nc-console-lines [runtime]="[first, second]" [limit]="3" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class PlayersHarness {
  readonly first = new RuntimeHostService();
  readonly second = new RuntimeHostService();
}

describe('ConsoleLinesComponent', () => {
  it('marks each line by its level', async () => {
    await renderLines([
      entry(1, 'log', 'hello'),
      entry(2, 'warn', 'odd'),
      entry(3, 'error', 'bad'),
    ]);
    expect(screen.getByText('> hello')).toBeInTheDocument();
    expect(screen.getByText('? odd')).toHaveClass('text-orange-ink');
    expect(screen.getByText('! bad')).toHaveClass('text-hot');
  });

  it('says the machine is silent until the game prints', async () => {
    await renderLines([]);
    expect(screen.getByText('The machine says nothing yet. Run the game.')).toBeInTheDocument();
  });

  it('says why it is silent where the browser gives no WebGL2, instead of asking for a run', async () => {
    const runtime = await renderLines([]);
    runtime.unsupported.set(true);
    expect(
      await screen.findByText('WebGL2 not available: the game did not start.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('The machine says nothing yet. Run the game.')).toBeNull();
  });

  it('says when the game halted', async () => {
    const runtime = await renderLines([entry(1, 'error', 'bad')]);
    expect(screen.queryByText('--- HALTED ---')).toBeNull();
    runtime.state.set('halted');
    expect(await screen.findByText('--- HALTED ---')).toBeInTheDocument();
  });

  it('keeps only the last lines it is limited to', async () => {
    await renderLines(
      [entry(1, 'log', 'one'), entry(2, 'log', 'two'), entry(3, 'log', 'three')],
      2,
    );
    expect(screen.queryByText('> one')).toBeNull();
    expect(screen.getByText('> two')).toBeInTheDocument();
    expect(screen.getByText('> three')).toBeInTheDocument();
  });

  it('shows no line under a limit of 0, and does not call the game silent', async () => {
    await renderLines([entry(1, 'log', 'one')], 0);
    expect(screen.queryByText('> one')).toBeNull();
    expect(screen.queryByText('The machine says nothing yet. Run the game.')).toBeNull();
  });

  it('shows several players as one log in the order printed, each line marked', async () => {
    const { fixture } = await render(PlayersHarness, {
      providers: [...testProviders(), RuntimeHostService],
    });
    const { first, second } = fixture.componentInstance;
    first.lines.set([entry(1, 'log', 'hosting', 10), entry(2, 'log', 'game on', 30)]);
    second.lines.set([entry(1, 'log', 'waiting', 5), entry(2, 'log', 'joined', 20)]);
    fixture.detectChanges();

    const lines = screen.getAllByText(/^P\d/u).map((mark) => mark.parentElement?.textContent);
    expect(lines.map((line) => line?.replace(/\s+/gu, ' ').trim())).toEqual([
      'P1 > hosting',
      'P2 > joined',
      'P1 > game on',
    ]);
    second.state.set('halted');
    fixture.detectChanges();
    expect(screen.getByText('--- HALTED ---', { exact: false })).toHaveTextContent('P2');
  });
});
