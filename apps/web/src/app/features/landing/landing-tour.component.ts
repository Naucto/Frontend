import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { TranslocoDirective } from '@jsverse/transloco';
import { IconComponent, MediaFrameComponent } from '@naucto/ui';

/**
 * The tour of the platform, on the address that sets no cookie. `frame-src` of
 * `nginx/security-headers.conf` names its origin: another one is refused by the browser.
 */
const TOUR = 'https://www.youtube-nocookie.com/embed/IhvRvVgW-Jo?autoplay=1&rel=0';

/**
 * The video that shows Naucto at work. It stands as a picture until it is asked for: nothing is
 * requested from the video's host, and the host learns of no visit, before the press.
 */
@Component({
  selector: 'nc-landing-tour',
  imports: [TranslocoDirective, IconComponent, MediaFrameComponent],
  templateUrl: './landing-tour.component.html',
  styles: `
    @keyframes prompt {
      50% {
        opacity: 0;
      }
    }
    [data-prompt] {
      animation: prompt 1.2s step-end infinite;
    }
    :host-context([data-reduce-motion]) [data-prompt] {
      animation: none;
    }
    @media (prefers-reduced-motion: reduce) {
      [data-prompt] {
        animation: none;
      }
    }
  `,
  host: { class: 'flat-lg bevel-fill-raised block p-1' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LandingTourComponent {
  protected readonly playing = signal(false);
  // A constant of this file, and the only address the frame is ever given.
  protected readonly tour = inject(DomSanitizer).bypassSecurityTrustResourceUrl(TOUR);
}
