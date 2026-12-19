import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
} from '@angular/core';

import { colourOf, IDENTITY_COLOURS, inkFor } from '../palette';

/** The three colours reserved for live collaboration cursors and carets. */
export type PresenceColour = 'sky' | 'blush' | 'jade';

/**
 * The six a person may choose to be drawn in: the presence three, plus the three accents.
 *
 * Wider than `PresenceColour` on purpose — a collaboration cursor has to be one of three that never
 * collide, whereas a person picking their own colour is choosing a label and may pick any of six.
 */
export type IdentityAccent = PresenceColour | 'gold' | 'orange' | 'hot';

/** How a call site may pin an avatar's fill when the identity colour is not what it means. */
export type AvatarColour = IdentityAccent | 'neutral' | number | `#${string}`;

/**
 * Each colour a person may wear, as a CSS fill and as the Tailwind background class that paints a
 * swatch of it, in the order a picker offers them.
 *
 * The classes are written out rather than built from the name: Tailwind reads the source text, so a
 * class string assembled at runtime does not exist by the time the stylesheet is built.
 */
export const PERSONAL_COLOURS: Record<IdentityAccent, { fill: string; swatch: string }> = {
  sky: { fill: 'var(--color-presence-sky)', swatch: 'bg-presence-sky' },
  blush: { fill: 'var(--color-presence-blush)', swatch: 'bg-presence-blush' },
  jade: { fill: 'var(--color-presence-jade)', swatch: 'bg-presence-jade' },
  gold: { fill: 'var(--color-gold)', swatch: 'bg-gold' },
  orange: { fill: 'var(--color-orange)', swatch: 'bg-orange' },
  hot: { fill: 'var(--color-hot)', swatch: 'bg-hot' },
};

export const PRESENCE_FRAMES: Record<PresenceColour, string> = {
  sky: 'border-presence-sky',
  blush: 'border-presence-blush',
  jade: 'border-presence-jade',
};

/** Up to this box the type scale holds the initial; past it, the initial grows with the box. */
const LARGEST_TYPED = 100;
const INITIAL_SHARE = 0.45;

/** The smallest box each step of the type scale is the initial of; below them all, the label step. */
const TYPE: readonly (readonly [number, string])[] = [
  [84, 'text-hero'],
  [66, 'text-display'],
  [44, 'text-title'],
  [36, 'text-ui'],
  [30, 'text-small'],
];

/**
 * Square avatar: image when available, else the first letter on the person's colour.
 *
 * The colour comes from the person, not the call site — pass `id` (or rely on `name`) and the same
 * user is the same colour everywhere. `colour` overrides it where the fill means something other
 * than who the person is.
 */
@Component({
  selector: 'nc-avatar',
  templateUrl: './avatar.component.html',
  host: {
    '[class]': 'classes()',
    '[style.width.px]': 'size()',
    '[style.height.px]': 'size()',
    '[style.--bv-fill]': 'fill()',
    '[style.color]': 'ink()',
    '[attr.title]': 'name()',
    role: 'img',
    '[attr.aria-label]': 'name()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AvatarComponent {
  readonly name = input.required<string>();
  readonly src = input<string | null>();
  /** Identity key for the stable colour; falls back to the name. */
  readonly id = input<string>();
  /** A presence colour, `gold` for the viewer's own row of a roster, `neutral`, an index, or a hex. */
  readonly colour = input<AvatarColour>();
  readonly size = input(24);
  /** Overlap the previous avatar, for presence stacks. */
  readonly overlap = input(false, { transform: booleanAttribute });

  protected readonly initial = computed(() => (this.name().trim()[0] ?? '?').toUpperCase());
  /**
   * Past the type scale, the initial keeps the share of the box the hero step has at its smallest,
   * in whole steps of the face's eight-pixel grid so its pixels stay square.
   */
  protected readonly initialPx = computed(() => {
    const size = this.size();
    return size > LARGEST_TYPED ? Math.round((size * INITIAL_SHARE) / 8) * 8 : null;
  });

  protected readonly fill = computed(() => {
    const chosen = this.colour();
    if (chosen === 'neutral') {
      return 'var(--color-line)';
    }
    if (typeof chosen === 'number') {
      return IDENTITY_COLOURS[chosen % IDENTITY_COLOURS.length] as string;
    }
    if (chosen && chosen in PERSONAL_COLOURS) {
      return PERSONAL_COLOURS[chosen as IdentityAccent].fill;
    }
    if (chosen) {
      return chosen;
    }
    return colourOf(this.id() ?? this.name());
  });

  protected readonly ink = computed(() => {
    const fill = this.fill();
    if (fill === 'var(--color-line)') {
      return 'var(--color-ink-2)';
    }
    return fill.startsWith('var(') ? 'var(--color-on-accent)' : inkFor(fill);
  });

  protected readonly classes = computed(() => {
    const type = TYPE.find(([from]) => this.size() >= from)?.[1] ?? 'text-label';
    return [
      'flat-sm bevel-edge-line-strong bevel-shade inline-flex shrink-0 items-center justify-center overflow-hidden leading-none uppercase',
      type,
      this.overlap() ? '-ml-1 shadow-[0_0_0_var(--nc-px)_var(--color-panel)] first:ml-0' : '',
    ].join(' ');
  });
}
