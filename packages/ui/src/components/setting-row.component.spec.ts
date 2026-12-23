import { render, screen } from '@testing-library/angular';

import { SettingRowComponent } from './setting-row.component';

describe('SettingRowComponent', () => {
  it('sets what is projected as its lead where the icon stands, and keeps the name on one line', async () => {
    const { container } = await render(
      `<nc-setting-row lead title="the_extremely_long_username" icon="trash">
        <span lead data-testid="lead">avatar</span>
        <button type="button">Remove</button>
      </nc-setting-row>`,
      { imports: [SettingRowComponent] },
    );
    const row = container.querySelector('nc-setting-row')!;

    expect(row.firstElementChild).toBe(screen.getByTestId('lead'));
    expect(row.querySelector('nc-icon')).toBeNull();
    expect(screen.getByText('the_extremely_long_username').classList).toContain('truncate');
    expect(row.className).toContain('grid-cols-[auto_minmax(0,1fr)_auto]');
    expect(screen.getByRole('button', { name: 'Remove' }).parentElement?.className).toContain(
      'max-sm:col-start-2',
    );
  });

  it('projects no lead and lets the title wrap without it', async () => {
    const { container } = await render(
      `<nc-setting-row title="Reduce motion" icon="pause">
        <span lead data-testid="lead">avatar</span>
      </nc-setting-row>`,
      { imports: [SettingRowComponent] },
    );
    const row = container.querySelector('nc-setting-row')!;

    expect(screen.queryByTestId('lead')).toBeNull();
    expect(row.querySelector('nc-icon')).not.toBeNull();
    expect(screen.getByText('Reduce motion').classList).not.toContain('truncate');
  });

  it('breaks an address between its words, and leaves its text whole', async () => {
    const address = 'lena.marie.martin@student.university.example';
    await render(`<nc-setting-row title="Email" hint="${address}" />`, {
      imports: [SettingRowComponent],
    });

    const hint = screen.getByText(address);
    expect(hint.classList).toContain('wrap-anywhere');
    expect(hint.innerHTML.replace(/<!--.*?-->/g, '')).toBe(
      'lena.<wbr>marie.<wbr>martin<wbr>@student.<wbr>university.example<wbr>',
    );
  });
});
