import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  viewChildren,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  BrandMarkComponent,
  ButtonDirective,
  DitherBackdropComponent,
  FitTextDirective,
  IconComponent,
  type IconName,
  IDENTITY_COLOURS,
  LogoComponent,
  MarkComponent,
  MediaFrameComponent,
  PagerComponent,
  prefersStill,
  SkeletonComponent,
  TabPanelDirective,
  TabsComponent,
  TooltipDirective,
} from '@naucto/ui';

import { github } from '../../core/auth/oauth/providers/github';
import { diskStyleFor } from '../../shared/game-card/disk-style';
import { FloppyComponent } from '../../shared/game-card/floppy.component';
import type { HeroEntry } from '../../shared/hub/hero-pile.component';
import { injectHubFeed } from '../../shared/queries/hub.queries';
import { RevealDirective } from './reveal.directive';
import { SOCIAL_LINKS } from './social-links';
import { TypedTitleComponent } from './typed-title.component';

/** How long a featured game stays in front before the next one takes its place, as on the hub. */
const TURN_MS = 6000;

/** The sections the side column leads to, in the order the page shows them. */
const STOPS: readonly { id: string; icon: IconName; label: string }[] = [
  { id: 'start', icon: 'home', label: 'landing.nav.start' },
  { id: 'create', icon: 'edit', label: 'landing.nav.create' },
  { id: 'watch', icon: 'video', label: 'landing.nav.watch' },
  { id: 'team', icon: 'users', label: 'landing.nav.team' },
  { id: 'about', icon: 'info-box', label: 'landing.nav.about' },
  { id: 'make', icon: 'plus', label: 'landing.nav.make' },
];

/** The people who make Naucto, as they asked to be named and linked. */
const TEAM = [
  { name: 'Louis', photo: 'louisrollet', href: 'https://www.linkedin.com/in/louis-rollet/' },
  { name: 'Théodore', photo: 'theodore', href: 'https://theodore.billotte.net/' },
  { name: 'Alexis', photo: 'alexis', href: 'https://www.linkedin.com/in/alexis-belmonte/' },
  { name: 'Vincent', photo: 'vincent', href: 'https://priax.org/' },
  { name: 'Guillaume', photo: 'guillaume', href: 'https://notgoyome.github.io' },
] as const;

type LandingClip = 'art' | 'code';

/**
 * What a visitor who is not signed in finds at the site's address: what Naucto is, the games the
 * hub features today, how it is made together, the team, and the ways in. Each section is a
 * screen of its own that the page settles on, and arrives as it is scrolled to.
 *
 * The video is YouTube's, and nothing is asked of YouTube until its Play is pressed: before that,
 * the frame shows a poster served by the app.
 */
@Component({
  selector: 'nc-landing-page',
  imports: [
    RouterLink,
    TranslocoDirective,
    BrandMarkComponent,
    ButtonDirective,
    DitherBackdropComponent,
    FitTextDirective,
    FloppyComponent,
    IconComponent,
    LogoComponent,
    MarkComponent,
    MediaFrameComponent,
    PagerComponent,
    RevealDirective,
    SkeletonComponent,
    TabPanelDirective,
    TabsComponent,
    TooltipDirective,
    TypedTitleComponent,
  ],
  templateUrl: './landing.page.html',
  styleUrl: './landing.page.css',
  host: {
    class:
      'block px-[calc(var(--nc-page-gutter)-var(--spacing)*2)] [--nc-page-gutter:clamp(28px,5vw,100px)] md:px-[calc(var(--nc-page-gutter)-var(--spacing)*3)]',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class LandingPage {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly transloco = inject(TranslocoService);
  private readonly still = prefersStill(this.host);

  protected readonly stops = STOPS;
  protected readonly team = TEAM;
  protected readonly socials = SOCIAL_LINKS;
  protected readonly githubMark = github.mark;
  /** The aurora behind the page: the palette's magenta, deep blue and teal. */
  protected readonly aurora = [IDENTITY_COLOURS[8], IDENTITY_COLOURS[10], IDENTITY_COLOURS[14]];

  protected readonly feed = injectHubFeed();
  protected readonly hero = computed<HeroEntry[]>(() =>
    (this.feed.data()?.hero ?? []).map(({ reason, reasonGame, game }) => ({
      reason: this.transloco.translate(`hub.reason.${reason}`, { name: reasonGame?.name ?? '' }),
      game,
    })),
  );
  protected readonly front = signal(0);
  protected readonly entry = computed(
    () => this.hero()[Math.min(this.front(), this.hero().length - 1)] ?? null,
  );
  protected readonly diskStyleFor = diskStyleFor;
  protected readonly names = computed(() => this.hero().map((entry) => entry.game.name));
  protected readonly turnMs = this.still ? 0 : TURN_MS;
  /** Someone is reading the featured game: the carousel holds. */
  protected readonly held = signal(false);
  /** Stopped by its pause button: neither the carousel nor the disk's clip moves. */
  protected readonly stopped = signal(false);

  protected readonly clip = signal<LandingClip>('art');
  /** Whether the clips of the Create section play; they wait for a press where motion stays still. */
  protected readonly clipsPlaying = signal(!this.still);
  private readonly clipVideos = viewChildren<ElementRef<HTMLVideoElement>>('clipVideo');

  /** The video is YouTube's frame only once its Play is pressed. */
  protected readonly videoOpen = signal(false);

  /** The section in the middle of the window, which the side column marks. */
  protected readonly current = signal(STOPS[0]?.id ?? '');
  private readonly sections = viewChildren<RevealDirective, ElementRef<HTMLElement>>(
    RevealDirective,
    { read: ElementRef },
  );

  /** Brings a section in, and the focus with it, so Tab goes on from there. */
  protected jump(event: Event, id: string): void {
    const section = this.host.querySelector<HTMLElement>(`#${id}`);
    if (!section) {
      return;
    }
    event.preventDefault();
    section.scrollIntoView({ behavior: prefersStill(this.host) ? 'auto' : 'smooth' });
    section.focus({ preventScroll: true });
  }

  constructor() {
    effect(() => {
      const playing = this.clipsPlaying();
      const shown = this.clip();
      for (const { nativeElement: video } of this.clipVideos()) {
        if (playing && video.dataset.clip === shown) {
          // A refused play leaves the first frame, which stands for the clip.
          video.play().catch(() => undefined);
        } else {
          video.pause();
        }
      }
    });

    // Scrolling that stops near a section settles on it. The first section is no stop: the page
    // opens at its top, the bar above it in sight. The setting is the document's, so it leaves
    // with the page.
    const root = this.document.documentElement;
    root.style.scrollSnapType = 'y proximity';

    effect((onCleanup) => {
      const sections = this.sections();
      if (!sections.length || typeof IntersectionObserver === 'undefined') {
        return;
      }
      const watch = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.isIntersecting) {
              this.current.set(entry.target.id);
            }
          }
        },
        { rootMargin: '-45% 0px -50% 0px' },
      );
      for (const { nativeElement: section } of sections) {
        watch.observe(section);
      }
      onCleanup(() => {
        watch.disconnect();
      });
    });

    inject(DestroyRef).onDestroy(() => {
      root.style.scrollSnapType = '';
    });
  }
}
