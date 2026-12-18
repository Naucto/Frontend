import { render, screen } from '@testing-library/angular';

import { EmptyStateComponent } from './empty-state.component';

describe('EmptyStateComponent', () => {
  it('ranks its title under a section heading, or right under the page heading when asked', async () => {
    const { fixture } = await render(EmptyStateComponent, {
      inputs: { icon: 'save', title: 'No games yet' },
    });
    expect(screen.getByRole('heading', { level: 3, name: 'No games yet' })).toBeTruthy();

    fixture.componentRef.setInput('level', 2);
    fixture.detectChanges();
    expect(screen.getByRole('heading', { level: 2, name: 'No games yet' })).toBeTruthy();
    expect(screen.queryByRole('heading', { level: 3 })).toBeNull();
  });

  it('is the page heading when the state is the whole page', async () => {
    await render(EmptyStateComponent, {
      inputs: { icon: 'folder-x', title: 'Nothing here', level: 1 },
    });
    expect(screen.getByRole('heading', { level: 1, name: 'Nothing here' })).toBeTruthy();
    expect(screen.getAllByRole('heading')).toHaveLength(1);
  });
});
