import { render, screen } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';

import { SkipLinkComponent } from './skip-link.component';

describe('SkipLinkComponent', () => {
  it('sends the focus to its target, which the next Tab enters', async () => {
    await render(
      `<nc-skip-link [target]="main" label="Skip to the content" />
       <button>Logo</button>
       <main #main tabindex="-1"><button>First control</button></main>`,
      { imports: [SkipLinkComponent] },
    );

    // jsdom never opens the popover and skips it on Tab; the end-to-end tests walk to it.
    screen.getByRole('link', { name: 'Skip to the content', hidden: true }).focus();
    await userEvent.keyboard('{Enter}');
    expect(screen.getByRole('main')).toHaveFocus();
    await userEvent.tab();
    expect(screen.getByRole('button', { name: 'First control' })).toHaveFocus();
  });
});
