import {
  ChangeDetectionStrategy,
  Component,
  computed,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink, RouterLinkActive } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonDirective, IconComponent, LogoComponent } from '@naucto/ui';
import { map } from 'rxjs';

import { AuthStore } from '../../core/auth/auth.store';
import { ReportProblemButtonComponent } from '../../shared/feedback/report-problem-button.component';
import { AccountMenuComponent } from './account-menu.component';
import { NotificationsBellComponent } from './notifications-bell.component';
import { SearchSuggestComponent } from './search-suggest.component';
import { ThemeSwitchComponent } from './theme-switch.component';

/** App-wide top bar: HUB / MY GAMES / FRIENDS / LEARN, search, NEW GAME, bell, account. */
@Component({
  selector: 'nc-top-bar',
  imports: [
    RouterLink,
    RouterLinkActive,
    TranslocoDirective,
    ButtonDirective,
    IconComponent,
    SearchSuggestComponent,
    AccountMenuComponent,
    NotificationsBellComponent,
    LogoComponent,
    ReportProblemButtonComponent,
    ThemeSwitchComponent,
  ],
  templateUrl: './top-bar.component.html',
  host: { class: 'block', '(document:keydown)': 'onKey($event)' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TopBarComponent {
  protected readonly auth = inject(AuthStore);
  /** The main menu: the pages of one's own only once signed in. */
  protected readonly navEntries = computed(() => [
    { route: '/hub', label: 'nav.hub' },
    ...(this.auth.isAuthenticated()
      ? [
          { route: '/games', label: 'nav.myGames' },
          { route: '/friends', label: 'nav.friends' },
        ]
      : []),
    { route: '/learn', label: 'nav.learn' },
  ]);
  private readonly route = inject(ActivatedRoute);
  private readonly searchBox = viewChild<SearchSuggestComponent, ElementRef<HTMLElement>>(
    'search',
    { read: ElementRef },
  );
  protected readonly menuOpen = signal(false);

  /** Echo the active query, so a shared `?q=` link shows what was searched for. */
  protected readonly query = toSignal(
    this.route.queryParamMap.pipe(map((params) => params.get('q') ?? '')),
    {
      initialValue: '',
    },
  );

  /** "/" focuses the search from anywhere that is not already a text field. */
  protected onKey(event: KeyboardEvent): void {
    if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) {
      return;
    }
    const tag = (event.target as HTMLElement | null)?.tagName;
    if (
      tag === 'INPUT' ||
      tag === 'TEXTAREA' ||
      (event.target as HTMLElement | null)?.isContentEditable
    ) {
      return;
    }
    const input = this.searchBox()?.nativeElement.querySelector('input');
    if (!input) {
      return;
    }
    event.preventDefault();
    input.focus();
  }
}
