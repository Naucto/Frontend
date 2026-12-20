import { DOCUMENT } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  linkedSignal,
  signal,
  viewChild,
  viewChildren,
} from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  BrandMarkComponent,
  ButtonDirective,
  DitherBackdropComponent,
  IconComponent,
  type IconName,
  IDENTITY_COLOURS,
  LogoComponent,
  MarkComponent,
  MediaFrameComponent,
  SkeletonComponent,
  TabPanelDirective,
  TabsComponent,
  TooltipDirective,
} from '@naucto/ui';

import { github } from '../../core/auth/oauth/providers/github';
import { ThemeService } from '../../core/theme/theme.service';
import { diskBody, diskStyleFor } from '../../shared/game-card/disk-style';
import { CarouselHoldDirective } from '../../shared/hub/carousel-hold.directive';
import { DiskFanComponent } from '../../shared/hub/disk-fan.component';
import type { HubGame } from '../../shared/hub/hub-game';
import { MiniEditorComponent } from '../../shared/mini-editor/mini-editor.component';
import { injectHubFeed } from '../../shared/queries/hub.queries';
import { HeroClipComponent } from './hero-clip.component';
import { RevealDirective } from './reveal.directive';
import { SOCIAL_LINKS } from './social-links';
import { TeamPortraitComponent } from './team-portrait.component';
import { TRY_EXAMPLE, TRY_TYPING } from './try-example';
import { TypedTitleComponent } from './typed-title.component';

/** The sections the side column leads to, in the order the page shows them. */
const STOPS: readonly { id: string; icon: IconName; label: string }[] = [
  { id: 'start', icon: 'home', label: 'landing.nav.start' },
  { id: 'create', icon: 'edit', label: 'landing.nav.create' },
  { id: 'try', icon: 'code', label: 'landing.nav.try' },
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

/** What the sky's small stars move for a pixel scrolled; the crossed ones are nearer and faster. */
const FAR_PACE = 0.12;
const NEAR_PACE = 0.3;
const KIT_PIXEL = 3;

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
    CarouselHoldDirective,
    DiskFanComponent,
    DitherBackdropComponent,
    HeroClipComponent,
    IconComponent,
    LogoComponent,
    MarkComponent,
    MediaFrameComponent,
    MiniEditorComponent,
    RevealDirective,
    SkeletonComponent,
    TabPanelDirective,
    TabsComponent,
    TeamPortraitComponent,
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
  private readonly theme = inject(ThemeService);
  private readonly router = inject(Router);

  protected readonly stops = STOPS;
  protected readonly team = TEAM;
  protected readonly socials = SOCIAL_LINKS;
  protected readonly tryExample = TRY_EXAMPLE;
  /** Where motion stays still, the example neither plays nor types until it is asked to. */
  protected readonly tryTyping = computed(() => (this.theme.still() ? [] : TRY_TYPING));
  protected readonly githubMark = github.mark;
  /** The aurora behind the page: the palette's magenta, deep blue and teal. */
  protected readonly aurora = [IDENTITY_COLOURS[8], IDENTITY_COLOURS[10], IDENTITY_COLOURS[14]];

  protected readonly feed = injectHubFeed();
  protected readonly games = computed(() =>
    (this.feed.data()?.hero ?? []).map(({ game }): HubGame => game),
  );
  protected readonly front = signal(0);
  /** The clips that could not be played: the carousel turns past them on its own time. */
  protected readonly broken = signal<ReadonlySet<string>>(new Set());
  /** The game in front, without the clip it could not play: its cover stands for it. */
  protected readonly game = computed(() => {
    const game = this.games()[Math.min(this.front(), this.games().length - 1)];
    return game && this.broken().has(game.id) ? { ...game, clipUrl: null } : (game ?? null);
  });
  /** What the ground takes when the cover gives no colours, as on the hub. */
  protected readonly tint = computed(() => {
    const game = this.game();
    return game ? diskBody(diskStyleFor(game)) : null;
  });
  protected readonly tints = computed(() => (this.game() ? [] : this.aurora));
  protected readonly still = this.theme.still;
  /** Where motion stays still, the clip in front plays once its Play is pressed, and not before. */
  protected readonly clipOn = linkedSignal({ source: this.front, computation: () => false });
  /** Loaded ahead while the clip in front plays, so the turn does not wait for it. */
  protected readonly nextClip = computed(() => {
    if (this.still() || this.games().length < 2) {
      return null;
    }
    const next = this.games()[(this.front() + 1) % this.games().length];
    return next && !this.broken().has(next.id) ? (next.clipUrl ?? null) : null;
  });

  protected readonly clip = signal<LandingClip>('art');
  /** Whether the clips of the Create section play; they wait for a press where motion stays still. */
  protected readonly clipsPlaying = linkedSignal(() => !this.theme.still());
  private readonly clipVideos = viewChildren<ElementRef<HTMLVideoElement>>('clipVideo');

  private readonly stars = viewChild<ElementRef<HTMLElement>>('stars');

  /** The video is YouTube's frame only once its Play is pressed. */
  protected readonly videoOpen = signal(false);

  /** The section in the middle of the window, which the side column marks. */
  protected readonly current = signal(STOPS[0]?.id ?? '');
  private readonly sections = viewChildren<RevealDirective, ElementRef<HTMLElement>>(
    RevealDirective,
    { read: ElementRef },
  );

  protected play(game: HubGame): void {
    void this.router.navigate(['/play', game.id]);
  }

  protected clipFailed(id: string): void {
    this.broken.update((broken) => new Set(broken).add(id));
  }

  /** Brings a section in, and the focus with it, so Tab goes on from there. */
  protected jump(event: Event, id: string): void {
    const section = this.host.querySelector<HTMLElement>(`#${id}`);
    if (!section) {
      return;
    }
    event.preventDefault();
    section.scrollIntoView({ behavior: this.theme.still() ? 'auto' : 'smooth' });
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

    // Scrolling always settles on a section. The page's top, with the bar above the first one,
    // and its end, with the footer, are stops too, and a section or a footer taller than the
    // window scrolls freely inside. The setting is the document's, so it leaves with the page.
    const root = this.document.documentElement;
    root.style.scrollSnapType = 'y mandatory';

    // The sky drifts up behind the page, slower than it, its two fields at their own pace and in
    // whole kit pixels. Still where motion is asked to stay still.
    effect((onCleanup) => {
      const sky = this.stars()?.nativeElement;
      const view = this.document.defaultView;
      if (!sky || !view || this.theme.still()) {
        return;
      }
      const offset = (pace: number): string =>
        String(-Math.round((view.scrollY * pace) / KIT_PIXEL) * KIT_PIXEL);
      let frame = 0;
      const drift = (): void => {
        frame = 0;
        sky.style.maskPosition = `0 ${offset(FAR_PACE)}px, 0 ${offset(NEAR_PACE)}px`;
      };
      const schedule = (): void => {
        frame ||= view.requestAnimationFrame(drift);
      };
      drift();
      view.addEventListener('scroll', schedule, { passive: true });
      onCleanup(() => {
        view.removeEventListener('scroll', schedule);
        view.cancelAnimationFrame(frame);
        sky.style.maskPosition = '';
      });
    });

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
