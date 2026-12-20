import { type ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { uuidOf } from '@naucto/api-client/testing';
import { PagerComponent } from '@naucto/ui';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ThemeService } from '../../core/theme/theme.service';
import { testProviders } from '../../testing/providers';
import { HeroBackdropComponent } from './hero-backdrop.component';
import { type HeroEntry, HeroPileComponent } from './hero-pile.component';
import type { HubGame } from './hub-game';
import { gameOf, installLayoutStubs, pointer } from './testing';

const ENTRIES: HeroEntry[] = [
  { reason: 'Your friends play', game: gameOf(1) },
  { reason: 'Continue', game: gameOf(2), mine: true },
  { reason: 'Trending', game: gameOf(3) },
  { reason: 'New and rising', game: gameOf(4) },
];

describe('HeroPileComponent', () => {
  let fixture: ComponentFixture<HeroPileComponent>;
  let hero: HTMLElement;
  let now: number;

  const status = (): string => hero.querySelector('[role="status"]')!.textContent.trim();
  const front = (): number => fixture.componentInstance.index();
  const pile = (): HTMLElement => hero.querySelector<HTMLElement>('.touch-pan-y')!;
  const key = (name: string): void => {
    hero
      .querySelector('[data-disk][tabindex="0"]')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
    fixture.detectChanges();
  };
  const wheel = (deltaY: number): boolean => {
    const event = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
    pile().dispatchEvent(event);
    fixture.detectChanges();
    return event.defaultPrevented;
  };

  beforeEach(() => {
    installLayoutStubs();
    now = 10_000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: testProviders() });
    fixture = TestBed.createComponent(HeroPileComponent);
    fixture.componentRef.setInput('entries', ENTRIES);
    fixture.detectChanges();
    hero = fixture.nativeElement as HTMLElement;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is a carousel that tells a screen reader the disk in front, and hides the scrambled text', () => {
    const section = hero.querySelector('section')!;
    expect(section.getAttribute('aria-roledescription')).toBe('carousel');
    expect(section.getAttribute('aria-label')).toBe('Featured games');
    expect(status()).toBe('1 of 4: Game 1, by maker1, 1k plays. What game 1 is.');
    expect(hero.querySelector('h2')?.getAttribute('aria-hidden')).toBe('true');
    expect(hero.querySelector('h2')?.textContent).toContain('Game 1');
    expect(hero.textContent).toContain('Your friends play');
  });

  it('offers the disk in front to play and the others to show, one tab stop among them', () => {
    const buttons = [...hero.querySelectorAll('nc-floppy')].map((disk) => disk.closest('button')!);
    expect(buttons.map((button) => button.getAttribute('aria-label'))).toEqual([
      'Game 1, by maker1, 10 likes, 1 comment, play',
      'Game 2, by maker2, 20 likes, 2 comments, show',
      'Game 3, by maker3, 30 likes, 3 comments, show',
      'Game 4, by maker4, 40 likes, 4 comments, show',
    ]);
    expect(buttons.map((button) => button.getAttribute('tabindex'))).toEqual([
      '0',
      '-1',
      '-1',
      '-1',
    ]);

    const played = vi.fn<(game: HubGame) => void>();
    fixture.componentInstance.picked.subscribe(played);
    buttons[2]!.click();
    fixture.detectChanges();
    expect(front()).toBe(2);
    expect(played).not.toHaveBeenCalled();

    buttons[2]!.click();
    expect(played).toHaveBeenCalledWith(expect.objectContaining({ id: uuidOf(3) }));
  });

  it('fans the disks behind the one in front, smaller and dimmer the further they are', () => {
    const cards = [...hero.querySelectorAll<HTMLElement>('.touch-pan-y > div')];
    expect(cards[0]!.style.transform).toBe(
      'translate(calc(var(--fan-x) * 0), calc(var(--fan-y) * 0)) rotate(0deg) scale(1.000)',
    );
    expect(cards[2]!.style.transform).toBe(
      'translate(calc(var(--fan-x) * 2), calc(var(--fan-y) * -2)) rotate(12deg) scale(0.720)',
    );
    expect(cards[0]!.style.opacity).toBe('1');
    expect(Number(cards[3]!.style.opacity)).toBeCloseTo(0.46);
    expect(cards.map((card) => card.style.zIndex)).toEqual(['10', '9', '8', '7']);
  });

  it('says the own game of the viewer in a chip beside the reason, and leaves out its byline', () => {
    expect(hero.querySelector('nc-avatar')).not.toBeNull();
    expect(hero.querySelector('nc-chip')).toBeNull();
    key('ArrowRight');
    expect(hero.querySelector('nc-avatar')).toBeNull();
    expect(hero.querySelector('nc-chip')?.textContent.trim()).toBe('Your game');
  });

  it('moves on the arrows, Home and End, and stops at both ends', () => {
    key('ArrowRight');
    key('ArrowDown');
    expect(front()).toBe(2);
    key('End');
    key('ArrowRight');
    expect(front()).toBe(3);
    expect(status()).toContain('4 of 4: Game 4');
    key('ArrowUp');
    expect(front()).toBe(2);
    key('Home');
    key('ArrowLeft');
    expect(front()).toBe(0);
  });

  it('hands the focus on to the disk that comes to the front', async () => {
    const front = (): HTMLButtonElement =>
      hero.querySelector<HTMLButtonElement>('[data-disk][tabindex="0"]')!;
    front().focus();
    key('ArrowRight');
    await fixture.whenStable();
    expect(document.activeElement).toBe(front());
    expect(front().getAttribute('aria-label')).toContain('Game 2');
  });

  it('moves one disk for a turn of the wheel, however long the turn goes on', () => {
    expect(wheel(20)).toBe(true);
    expect(front()).toBe(0);
    expect(wheel(30)).toBe(true);
    expect(front()).toBe(1);

    now += 100;
    expect(wheel(120)).toBe(true);
    expect(front()).toBe(1);

    now += 500;
    wheel(60);
    expect(front()).toBe(2);
  });

  it('forgets a turn that stopped short, and gives the wheel back to the page at both ends', () => {
    wheel(30);
    now += 300;
    wheel(30);
    expect(front()).toBe(0);

    expect(wheel(-100)).toBe(false);
    fixture.componentInstance.index.set(3);
    fixture.detectChanges();
    expect(wheel(100)).toBe(false);
    expect(front()).toBe(3);
  });

  it('moves a disk for every stretch of a drag, and swallows the click that ends it', () => {
    fixture.componentInstance.index.set(3);
    fixture.detectChanges();
    pointer(pile(), 'pointerdown', 'mouse', { x: 100, y: 200 });
    pointer(pile(), 'pointermove', 'mouse', { x: 185, y: 200 });
    pointer(pile(), 'pointermove', 'mouse', { x: 270, y: 204 });
    pointer(pile(), 'pointerup', 'mouse', { x: 270, y: 204 });
    fixture.detectChanges();
    expect(front()).toBe(1);

    const played = vi.fn();
    fixture.componentInstance.picked.subscribe(played);
    hero.querySelector<HTMLButtonElement>('button[tabindex="0"]')!.click();
    expect(played).not.toHaveBeenCalled();
  });

  it('turns on its own, and holds while the pointer or the focus is on it', () => {
    const pager = (): PagerComponent =>
      fixture.debugElement.query(By.directive(PagerComponent)).componentInstance as PagerComponent;
    expect(pager().autoplay()).toBeGreaterThan(0);
    expect(pager().paused()).toBe(false);
    expect(hero.querySelector('[role="status"]')!.getAttribute('aria-live')).toBe('off');

    hero.dispatchEvent(new PointerEvent('pointerenter'));
    fixture.detectChanges();
    expect(pager().paused()).toBe(true);
    expect(hero.querySelector('[role="status"]')!.getAttribute('aria-live')).toBe('polite');

    hero.dispatchEvent(new PointerEvent('pointerleave'));
    fixture.detectChanges();
    expect(pager().paused()).toBe(false);

    hero.querySelector('section')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    fixture.detectChanges();
    expect(pager().paused()).toBe(true);
  });

  it('stops turning and playing on its pause button, and starts both again on Play', () => {
    const pager = fixture.debugElement.query(By.directive(PagerComponent))
      .componentInstance as PagerComponent;
    const backdrop = fixture.debugElement.query(By.directive(HeroBackdropComponent))
      .componentInstance as HeroBackdropComponent;
    const toggle = (name: string): HTMLButtonElement =>
      hero.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;

    toggle('Pause the carousel').click();
    fixture.detectChanges();
    expect(pager.stopped()).toBe(true);
    expect(backdrop.paused()).toBe(true);
    expect(hero.querySelector('[role="status"]')!.getAttribute('aria-live')).toBe('polite');

    // Play is asked for from inside the pile, where the focus would otherwise hold it.
    hero.querySelector('section')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true }));
    toggle('Play the carousel').click();
    fixture.detectChanges();
    expect(pager.stopped()).toBe(false);
    expect(pager.paused()).toBe(false);
    expect(backdrop.paused()).toBe(false);
    expect(toggle('Pause the carousel')).not.toBeNull();
  });

  it('does not turn on its own where the app is asked for less motion', () => {
    const pager = (): PagerComponent =>
      fixture.debugElement.query(By.directive(PagerComponent)).componentInstance as PagerComponent;
    expect(pager().autoplay()).toBeGreaterThan(0);

    TestBed.inject(ThemeService).reduceMotion.set(true);
    fixture.detectChanges();
    expect(pager().autoplay()).toBe(0);
    expect(hero.querySelector('button[aria-label="Pause the carousel"]')).toBeNull();
  });

  it('names its dots after the games', () => {
    const dots = [...hero.querySelectorAll('[role="tab"]')];
    expect(dots.map((dot) => dot.getAttribute('aria-label'))).toEqual([
      'Game 1',
      'Game 2',
      'Game 3',
      'Game 4',
    ]);
    (dots[3] as HTMLElement).click();
    fixture.detectChanges();
    expect(front()).toBe(3);
  });
});
