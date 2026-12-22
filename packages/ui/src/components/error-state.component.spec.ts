import { render, screen } from '@testing-library/angular';

import { ErrorStateComponent } from './error-state.component';

describe('ErrorStateComponent', () => {
  it('ranks its title under a section heading, or right under the page heading when asked', async () => {
    const { fixture } = await render(ErrorStateComponent, {
      inputs: { title: 'Could not load your games' },
    });
    expect(
      screen.getByRole('heading', { level: 3, name: 'Could not load your games' }),
    ).toBeTruthy();

    fixture.componentRef.setInput('level', 2);
    fixture.detectChanges();
    expect(
      screen.getByRole('heading', { level: 2, name: 'Could not load your games' }),
    ).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('is the page heading when the state is the whole page', async () => {
    await render(ErrorStateComponent, {
      inputs: { title: 'Could not load this collection', level: 1 },
    });
    expect(
      screen.getByRole('heading', { level: 1, name: 'Could not load this collection' }),
    ).toBeTruthy();
    expect(screen.getAllByRole('heading')).toHaveLength(1);
  });

  it('takes no room of its own in a box, and shows its icon only where the box is tall', async () => {
    const { fixture, container } = await render(ErrorStateComponent, {
      inputs: { title: 'No picture', hint: 'Nothing to draw with.' },
    });
    const host = fixture.nativeElement as HTMLElement;
    expect(host).toHaveClass('py-[36px]');

    fixture.componentRef.setInput('boxed', true);
    fixture.detectChanges();
    expect(host).not.toHaveClass('py-[36px]');
    expect(container.querySelector('nc-icon')?.parentElement).toHaveClass('hidden');
  });
});
