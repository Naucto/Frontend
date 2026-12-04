import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  ElementRef,
  inject,
  signal,
  viewChildren,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ArrowLinkDirective,
  ButtonDirective,
  DitherBackdropComponent,
  IconComponent,
  type IconName,
  IDENTITY_COLOURS,
  LogoComponent,
  MarkComponent,
  MediaFrameComponent,
  prefersStill,
} from '@naucto/ui';

import { injectHubFeed } from '../../shared/queries/hub.queries';
import { LandingArcadeComponent } from './landing-arcade.component';
import { LandingCarouselComponent } from './landing-carousel.component';
import { LandingPlaygroundComponent } from './landing-playground.component';
import { LandingPortraitComponent } from './landing-portrait.component';
import { LandingSectionDirective } from './landing-section.directive';
import { LandingStarsComponent } from './landing-stars.component';
import { LandingTourComponent } from './landing-tour.component';

/** The sections in the order of the page, each with its glyph in the navigation at the side. */
const SECTIONS: readonly { id: string; icon: IconName }[] = [
  { id: 'hero', icon: 'home' },
  { id: 'create', icon: 'edit' },
  { id: 'try', icon: 'code' },
  { id: 'watch', icon: 'video' },
  { id: 'team', icon: 'users' },
  { id: 'about', icon: 'info-box' },
  { id: 'cta', icon: 'plus' },
];

const TEAM: readonly { name: string; photo: string; link: string }[] = [
  { name: 'Louis', photo: 'louis', link: 'https://www.linkedin.com/in/louis-rollet/' },
  { name: 'Théodore', photo: 'theodore', link: 'https://theodore.billotte.net/' },
  { name: 'Alexis', photo: 'alexis', link: 'https://www.linkedin.com/in/alexis-belmonte/' },
  { name: 'Vincent', photo: 'vincent', link: 'https://priax.org/' },
  { name: 'Guillaume', photo: 'guillaume', link: 'https://notgoyome.github.io' },
];

const SOCIALS: readonly { name: string; link: string }[] = [
  { name: 'GitHub', link: 'https://github.com/Naucto' },
  { name: 'YouTube', link: 'https://www.youtube.com/@Naucto' },
  { name: 'TikTok', link: 'https://www.tiktok.com/@naucto' },
  { name: 'Instagram', link: 'https://www.instagram.com/nauctogames/' },
  { name: 'Reddit', link: 'https://www.reddit.com/r/naucto/' },
  { name: 'X', link: 'https://x.com/NauctoGames' },
];

/** The three colours of the ground: plum, navy and teal, each a blob of the dither. */
const GROUND = [IDENTITY_COLOURS[8], IDENTITY_COLOURS[10], IDENTITY_COLOURS[14]];

const SECTION =
  'relative mx-auto flex w-full max-w-[1240px] flex-col justify-center py-6 outline-none';
const HEADING = 'font-display text-[clamp(28px,3.4vw,40px)] leading-[1.1] text-pretty text-ink';

/** What the document takes while the page is open: its sections draw the scroll to their top. */
const SNAP = ['motion-safe:snap-y', 'motion-safe:snap-proximity'];

/**
 * What someone who has never seen Naucto lands on: the games the hub features today, what
 * making one together looks like, a program to change by hand, the tour, the people behind it
 * and the ways in. A signed-in reader is sent to the hub instead.
 *
 * Every section fills the window and plays its parts in as it arrives
 * (`LandingSectionDirective`); the navigation at the side shows how much of each is in view.
 */
@Component({
  selector: 'nc-landing-page',
  imports: [
    RouterLink,
    TranslocoDirective,
    ArrowLinkDirective,
    ButtonDirective,
    DitherBackdropComponent,
    IconComponent,
    LandingArcadeComponent,
    LandingCarouselComponent,
    LandingPlaygroundComponent,
    LandingPortraitComponent,
    LandingSectionDirective,
    LandingStarsComponent,
    LandingTourComponent,
    LogoComponent,
    MarkComponent,
    MediaFrameComponent,
  ],
  templateUrl: './landing.page.html',
  styleUrl: './landing.page.css',
  // The shell's own padding is taken back above and below, so the first section and the bar
  // fill the window together and the last one runs down to the footer.
  host: { class: '-my-2 block md:-my-3' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class LandingPage {
  protected readonly sections = SECTIONS;
  protected readonly team = TEAM;
  protected readonly socials = SOCIALS;
  protected readonly ground = GROUND;
  protected readonly sectionClass = SECTION;
  protected readonly headingClass = HEADING;

  protected readonly feed = injectHubFeed();
  /** Which of the two editors the studio's screen shows. */
  protected readonly studio = signal<'art' | 'code'>('art');
  /** Whether what moves is left out: the studio's clips then wait to be played. */
  protected readonly still = signal(false);

  private readonly placed = viewChildren(LandingSectionDirective);
  /** The section that fills most of the window, by its place in `sections`. */
  protected readonly current = computed(() =>
    this.placed().findIndex((section) => section.share() >= 0.6),
  );

  /** How much of a section's glyph is lit: the share of the window it fills, from the foot up. */
  protected lit(index: number): string {
    return `inset(${String(100 - (this.placed()[index]?.share() ?? 0) * 100)}% 0 0 0)`;
  }

  /** Scrolls to a section and hands it the focus, so the next Tab goes on from there. */
  protected jump(event: Event, id: string): void {
    event.preventDefault();
    const section = this.placed().find((each) => each.element.id === id)?.element;
    section?.scrollIntoView({ behavior: prefersStill(section) ? 'auto' : 'smooth' });
    section?.focus({ preventScroll: true });
  }

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const root = inject(DOCUMENT).documentElement;
    root.classList.add(...SNAP);
    inject(DestroyRef).onDestroy(() => {
      root.classList.remove(...SNAP);
    });
    // Read once it stands in the page: the app's own setting is marked on an ancestor.
    afterNextRender(() => {
      this.still.set(prefersStill(host));
    });
  }
}
