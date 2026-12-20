import { Component, input, signal } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonDirective, IconComponent, LogoComponent } from '@naucto/ui';
import { render, type RenderResult, screen } from '@testing-library/angular';
import { describe, expect, it } from 'vitest';

import { AuthStore } from '../../core/auth/auth.store';
import { testProviders } from '../../testing/providers';
import { TopBarComponent } from './top-bar.component';

@Component({ selector: 'nc-search-suggest', template: '' })
class SearchSuggestStub {
  readonly query = input('');
  readonly placeholder = input('');
}

@Component({ selector: 'nc-account-menu', template: '' })
class AccountMenuStub {}

@Component({ selector: 'nc-notifications-bell', template: '' })
class NotificationsBellStub {}

@Component({ selector: 'nc-report-problem-button', template: '' })
class ReportProblemButtonStub {}

@Component({ selector: 'nc-theme-switch', template: '' })
class ThemeSwitchStub {}

describe('TopBarComponent', () => {
  const renderBar = (signedIn: boolean): Promise<RenderResult<TopBarComponent>> =>
    render(TopBarComponent, {
      providers: [
        ...testProviders(),
        { provide: AuthStore, useValue: { isAuthenticated: signal(signedIn) } },
      ],
      componentImports: [
        RouterLink,
        RouterLinkActive,
        TranslocoDirective,
        ButtonDirective,
        IconComponent,
        LogoComponent,
        SearchSuggestStub,
        AccountMenuStub,
        NotificationsBellStub,
        ReportProblemButtonStub,
        ThemeSwitchStub,
      ],
    });

  it('leads a visitor home to the landing', async () => {
    await renderBar(false);

    expect(screen.getByRole('link', { name: 'Naucto' }).getAttribute('href')).toBe('/');
  });

  it('leads a signed-in reader home to the hub', async () => {
    await renderBar(true);

    expect(screen.getByRole('link', { name: 'Naucto' }).getAttribute('href')).toBe('/hub');
  });
});
