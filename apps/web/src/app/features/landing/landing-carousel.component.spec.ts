import { signal } from '@angular/core';
import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslocoService } from '@jsverse/transloco';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { gameOf } from '../../shared/hub/testing';
import { testProviders } from '../../testing/providers';
import { LandingCarouselComponent } from './landing-carousel.component';

const text = (element: Element | null | undefined): string =>
  (element?.textContent ?? '').replace(/\s+/g, ' ').trim();

const HERO = [
  { reason: 'GAME_OF_THE_WEEK', game: gameOf(1) },
  { reason: 'TRENDING', game: gameOf(2) },
  { reason: 'NEW_AND_RISING', game: gameOf(3) },
];

describe('LandingCarouselComponent', () => {
  let fixture: ComponentFixture<LandingCarouselComponent>;
  const host = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const refetch = vi.fn();
  const data = signal<unknown>(undefined);
  const failed = signal(false);

  const show = (): void => {
    fixture = TestBed.createComponent(LandingCarouselComponent);
    fixture.componentRef.setInput('feed', {
      data,
      isError: failed,
      isPending: () => data() === undefined && !failed(),
      refetch,
    });
    fixture.detectChanges();
  };
  const button = (name: string): HTMLElement | null =>
    host().querySelector<HTMLElement>(`[aria-label="${name}"]`);

  beforeEach(async () => {
    refetch.mockClear();
    data.set({ day: '2026-12-04', hero: HERO, shelves: [], more: [] });
    failed.set(false);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: testProviders() });
    const transloco = TestBed.inject(TranslocoService);
    await new Promise<void>((resolve) => {
      transloco.load('en').subscribe(() => {
        resolve();
      });
    });
  });

  it('shows the first game the hub features, with why and the way in', () => {
    show();
    expect(text(host())).toContain('Game of the week');
    expect(text(host().querySelector('[role="status"]'))).toContain('1 of 3: Game 1, by maker1');
    expect(button('Play Game 1')?.getAttribute('href')).toBe(`/play/${HERO[0]?.game.id ?? ''}`);
  });

  it('goes on to the next game and round to the first again', () => {
    show();
    button('Next game')?.click();
    fixture.detectChanges();
    expect(button('Play Game 2')).not.toBeNull();
    button('Previous game')?.click();
    button('Previous game')?.click();
    fixture.detectChanges();
    expect(button('Play Game 3')).not.toBeNull();
  });

  it('holds one slide in front and sends the one it replaces out by the other side', () => {
    show();
    const places = (): string[] =>
      [...host().querySelectorAll<HTMLElement>('a[aria-hidden="true"]')].map(
        (slide) => slide.style.translate,
      );
    expect(places()).toEqual(['0% 0', '100% 0', '-100% 0']);
    button('Next game')?.click();
    fixture.detectChanges();
    expect(places()).toEqual(['-100% 0', '0% 0', '100% 0']);
  });

  it('offers no way round a single game', () => {
    data.set({ day: '2026-12-04', hero: HERO.slice(0, 1), shelves: [], more: [] });
    show();
    expect(button('Play Game 1')).not.toBeNull();
    expect(button('Next game')).toBeNull();
  });

  it('says the games could not be loaded, and asks again when told to', () => {
    data.set(undefined);
    failed.set(true);
    show();
    expect(text(host())).toContain('Could not load the hub');
    host().querySelector<HTMLElement>('nc-error-state button')?.click();
    expect(refetch).toHaveBeenCalledOnce();
  });
});
