import { render, screen } from '@testing-library/angular';

import { ProgressComponent } from './progress.component';

describe('ProgressComponent', () => {
  it('is a progress bar that says how far along it is', async () => {
    await render(ProgressComponent, {
      inputs: { value: 2, max: 4, label: 'Import', valueText: 'Uploading' },
    });
    const bar = screen.getByRole('progressbar', { name: 'Import' });
    expect(bar).toHaveAttribute('aria-valuemin', '0');
    expect(bar).toHaveAttribute('aria-valuemax', '4');
    expect(bar).toHaveAttribute('aria-valuenow', '2');
    expect(bar).toHaveAttribute('aria-valuetext', 'Uploading');
    expect(screen.queryByRole('meter')).toBeNull();
  });

  it('fills its share of the track, and never past its ceiling', async () => {
    const { container, rerender } = await render(ProgressComponent, {
      inputs: { value: 1, max: 3, label: 'Import' },
    });
    const fill = (): HTMLElement => container.querySelector<HTMLElement>('.fill')!;
    expect(Number(fill().style.getPropertyValue('--share'))).toBeCloseTo(1 / 3);
    expect(fill().classList).toContain('glare-sweep');
    await rerender({ inputs: { value: 9, max: 3, label: 'Import' } });
    expect(fill().style.getPropertyValue('--share')).toBe('1');
  });

  it('leaves out its value while the amount is unknown', async () => {
    const { container } = await render(ProgressComponent, { inputs: { label: 'Import' } });
    const bar = screen.getByRole('progressbar', { name: 'Import' });
    expect(bar).not.toHaveAttribute('aria-valuenow');
    expect(container.querySelector('.run')).not.toBeNull();
    expect(container.querySelector('.fill')).toBeNull();
  });
});
