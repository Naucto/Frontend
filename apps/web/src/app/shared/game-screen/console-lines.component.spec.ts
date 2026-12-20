import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import type { ConsoleEntry } from '@naucto/engine';
import { render, screen } from '@testing-library/angular';
import { describe, expect, it } from 'vitest';

import { testProviders } from '../../testing/providers';
import { ConsoleLinesComponent } from './console-lines.component';
import { RuntimeHostService } from './runtime-host.service';

const entry = (id: number, level: ConsoleEntry['level'], text: string): ConsoleEntry => ({
  id,
  level,
  text,
  frame: 0,
  time: 0,
});

@Component({
  selector: 'nc-console-lines-host',
  imports: [ConsoleLinesComponent],
  providers: [RuntimeHostService],
  template: '<nc-console-lines [runtime]="own" />',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
class ConsoleLinesHarness {
  readonly own = inject(RuntimeHostService);
}

const renderLines = async (lines: ConsoleEntry[]): Promise<RuntimeHostService> => {
  const { fixture } = await render(ConsoleLinesHarness, { providers: testProviders() });
  const { own } = fixture.componentInstance;
  own.lines.set(lines);
  fixture.detectChanges();
  return own;
};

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

  it('says when the game halted', async () => {
    const runtime = await renderLines([entry(1, 'error', 'bad')]);
    expect(screen.queryByText('--- HALTED ---')).toBeNull();
    runtime.state.set('halted');
    expect(await screen.findByText('--- HALTED ---')).toBeInTheDocument();
  });
});
