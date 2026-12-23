import { render, screen } from '@testing-library/angular';

import { DialogShellComponent } from './dialog-shell.component';

describe('DialogShellComponent', () => {
  it.each([
    ['', true],
    ['lead="Why it is asked."', false],
    ['scrollable', false],
  ])('leaves room under a title with nothing between it and the body: %s', async (inputs, room) => {
    await render(
      `<nc-dialog-shell title="Delete it?" ${inputs}><p>It goes.</p></nc-dialog-shell>`,
      {
        imports: [DialogShellComponent],
      },
    );

    expect(screen.getByText('It goes.').parentElement?.classList.contains('mt-[10px]')).toBe(room);
  });
});
