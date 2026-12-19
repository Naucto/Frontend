import { Component } from '@angular/core';
import { provideRouter, RouterLink } from '@angular/router';
import { render, screen } from '@testing-library/angular';

import { ArrowLinkDirective } from './arrow-link.directive';

@Component({
  imports: [ArrowLinkDirective, RouterLink],
  template: `
    <a ncArrowLink routerLink="/u/louis">View profile</a>
    <p>
      No account?
      <button ncArrowLink plain type="button" class="text-gold-ink">Make one</button>
    </p>
  `,
})
class Host {}

describe('ArrowLinkDirective', () => {
  it('keeps the routed address and the words of the link it styles', async () => {
    await render(Host, { providers: [provideRouter([])] });
    const link = screen.getByRole('link', { name: 'View profile' });
    expect(link).toHaveAttribute('href', '/u/louis');
    expect(link.className.split(' ')).toEqual(
      expect.arrayContaining(['text-gold-ink', 'text-label', 'tracking-wide', 'uppercase']),
    );
  });

  it('underlines the words and draws the arrow after them', async () => {
    await render(Host, { providers: [provideRouter([])] });
    expect(screen.getByRole('link').className.split(' ')).toContain('link-arrow');
  });

  it('leaves the case and the colour of a plain link to the words around it', async () => {
    await render(Host, { providers: [provideRouter([])] });
    const action = screen.getByRole('button', { name: 'Make one' });
    const classes = action.className.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['link-arrow', 'text-gold-ink']));
    expect(classes).not.toContain('uppercase');
    expect(classes).not.toContain('text-label');
  });
});
