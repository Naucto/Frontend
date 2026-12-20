import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { client, type UserAnalyticsSummaryDto } from '@naucto/api-client';
import { uuidOf } from '@naucto/api-client/testing';
import { DialogService } from '@naucto/ui';
import { QueryClient } from '@tanstack/angular-query-experimental';
import { render, screen, within } from '@testing-library/angular';
import userEvent from '@testing-library/user-event';
import { of } from 'rxjs';

import { BrowserAccountService } from '../../core/analytics/browser-account.service';
import { FeaturesService } from '../../core/config/features.service';
import { qk } from '../../shared/queries/query-keys';
import { testProviders } from '../../testing/providers';
import { PrivacySettingsComponent } from './privacy-settings.component';

const SUMMARY: UserAnalyticsSummaryDto = {
  tracked: true,
  linkedBrowsers: 2,
  lifetime: { plays: 14, playtimeMs: (3 * 60 + 12) * 60_000 },
  thisMonth: { plays: 3, playtimeMs: 45 * 60_000 },
  gamesPlayed: 4,
  topGames: [
    {
      releaseId: uuidOf(7),
      name: 'Ferry Click',
      creator: { id: uuidOf(3), username: 'maker' },
      coverUrl: 'https://cdn.test/cover.png?v=1',
      disk: { color: '#ff8426', finish: 'solid' },
      plays: 9,
      playtimeMs: 2 * 3_600_000,
    },
    {
      releaseId: uuidOf(8),
      name: null,
      creator: null,
      coverUrl: null,
      disk: null,
      plays: 1,
      playtimeMs: 60_000,
    },
  ],
  lastActiveAt: '2026-10-01T10:00:00.000Z',
  lastActiveIsExact: true,
};

const realFetch = globalThis.fetch;
let requests: string[];

const serve = (summary: UserAnalyticsSummaryDto): void => {
  globalThis.fetch = (async (request: Request) => {
    requests.push(`${request.method} ${new URL(request.url).pathname}`);
    const body = request.method === 'DELETE' ? { erasedBrowsers: 2 } : summary;
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }) as unknown as typeof fetch;
};

const mount = async (analytics: boolean): Promise<{ afterErase: ReturnType<typeof vi.fn> }> => {
  const afterErase = vi.fn(async () => undefined);
  await render(PrivacySettingsComponent, {
    providers: [
      ...testProviders(),
      { provide: FeaturesService, useValue: { analytics: signal(analytics) } },
      { provide: BrowserAccountService, useValue: { afterErase } },
      { provide: DialogService, useValue: { open: () => ({ closed: of(true) }) } },
    ],
  });
  return { afterErase };
};

describe('PrivacySettingsComponent', () => {
  beforeEach(() => {
    requests = [];
    // jsdom has no ResizeObserver, and a disk fits its name under it through one.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      },
    );
    client.setConfig({ baseUrl: 'https://api.test', throwOnError: false });
  });

  afterEach(() => {
    globalThis.fetch = realFetch;
    vi.unstubAllGlobals();
  });

  it('shows what was counted for the account', async () => {
    serve(SUMMARY);
    await mount(true);

    expect(await screen.findByText('3 h 12 min in all')).toBeInTheDocument();
    expect(screen.getByText('45 min this month')).toBeInTheDocument();
    expect(screen.getByText('14 in all')).toBeInTheDocument();
    expect(screen.getByText('3 this month')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Ferry Click' })).toHaveAttribute(
      'href',
      `/play/${uuidOf(7)}`,
    );
    expect(screen.getByText('A deleted game')).toBeInTheDocument();
    expect(screen.getByText('2 h')).toBeInTheDocument();
  });

  it('lays each game played longest out as a disk with its creator, time and plays', async () => {
    serve(SUMMARY);
    const { container } = await render(PrivacySettingsComponent, {
      providers: [
        ...testProviders(),
        { provide: FeaturesService, useValue: { analytics: signal(true) } },
        { provide: BrowserAccountService, useValue: { afterErase: vi.fn() } },
      ],
    });

    const games = await screen.findAllByRole('listitem');
    const [played, deleted] = games as [HTMLElement, HTMLElement];
    expect(played).toHaveTextContent('maker');
    expect(within(played).getByText('Play time')).toHaveClass('sr-only');
    expect(within(played).getByText('Games started')).toHaveClass('sr-only');
    expect(played).toHaveTextContent('9');
    expect(played.querySelector('img')).toHaveAttribute('src', 'https://cdn.test/cover.png?v=1');
    expect(deleted).toHaveTextContent('1 min');
    expect(deleted.querySelector('a')).toBeNull();
    expect(deleted).not.toHaveTextContent('maker');
    expect(container.querySelectorAll('nc-floppy')).toHaveLength(2);
  });

  it('hides the games played longest once a reload fails, as it does the counts', async () => {
    serve(SUMMARY);
    await mount(true);
    expect(await screen.findByText('Played longest')).toBeInTheDocument();

    globalThis.fetch = async () => new Response('{}', { status: 500 });
    await TestBed.inject(QueryClient).refetchQueries({ queryKey: qk.myAnalytics() });

    expect(
      await screen.findByText('Could not load what was counted. Try again later.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Played longest')).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Ferry Click' })).not.toBeInTheDocument();
  });

  it('says when no game was played yet', async () => {
    serve({ ...SUMMARY, topGames: [] });
    await mount(true);

    expect(await screen.findByText('No game played yet.')).toBeInTheDocument();
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('says when nothing was counted', async () => {
    serve({ ...SUMMARY, tracked: false, linkedBrowsers: 0, topGames: [] });
    await mount(true);

    expect(await screen.findByText(/Nothing has been counted/)).toBeInTheDocument();
  });

  it('keeps the history and its controls with analytics off, without the choice', async () => {
    serve(SUMMARY);
    await mount(false);

    expect(await screen.findByText('Linked browsers')).toBeInTheDocument();
    expect(screen.queryByText('Usage analytics')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Erase' })).toBeInTheDocument();
  });

  it('erases once confirmed, then starts the browser afresh', async () => {
    serve(SUMMARY);
    const { afterErase } = await mount(true);

    await userEvent.click(await screen.findByRole('button', { name: 'Erase' }));

    await vi.waitFor(() => {
      expect(afterErase).toHaveBeenCalled();
    });
    expect(requests).toContain('DELETE /users/me/analytics');
  });
});
