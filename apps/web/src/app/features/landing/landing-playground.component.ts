import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  viewChild,
  viewChildren,
  type WritableSignal,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { BUBBLEGUM_16, buildFontAtlas, FONT_HEIGHT, FONT_WIDTH } from '@naucto/engine';
import {
  MediaFrameComponent,
  NumberFieldComponent,
  prefersStill,
  type PresenceColour,
  PresenceFlagComponent,
  SwatchPickerComponent,
} from '@naucto/ui';

import { luaTokens, type LuaTone } from './lua-tokens';

/** The console's screen, and where the program below puts its balls on it. */
const SCREEN = { width: 320, height: 180 };
const RADIUS = 6;
const GREETING = 'hello naucto';
const GREETING_COLOUR = 5;

/**
 * What the screen beside it draws, as Naucto runs it. The three values it reads are the lines
 * above it, which the page keeps as fields.
 */
const PROGRAM = `local t = 0

function _update()
  t = t + sys.dt() * speed
end

function _draw()
  gfx.clear(0)
  for i = 1, balls do
    local x = 160 + math.cos(t + i) * 120
    local y = 90 + math.sin(t * 1.3 + i) * 60
    gfx.fill_circle(x, y, ${String(RADIUS)}, color)
  end
  gfx.print("${GREETING}", 4, 4, ${String(GREETING_COLOUR)})
end`;

const TONE: Record<LuaTone, string> = {
  plain: '',
  comment: 'text-ink-4',
  string: 'text-jade-ink',
  number: 'text-gold-ink',
  keyword: 'text-blush-ink',
  local: 'text-sky-ink',
  callback: 'text-ink',
};

const RING: Record<PresenceColour, string> = {
  sky: 'shadow-[0_0_0_3px_var(--color-presence-sky)]',
  blush: 'shadow-[0_0_0_3px_var(--color-presence-blush)]',
  jade: 'shadow-[0_0_0_3px_var(--color-presence-jade)]',
};

type KnobName = 'balls' | 'speed' | 'color';

interface Knob {
  name: KnobName;
  value: WritableSignal<number>;
  min: number;
  max: number;
  step: number;
  /** The collaborator typing in it, by their colour. */
  ring: WritableSignal<PresenceColour | null>;
}

/** Where a collaborator's pointer goes next: a field, a spot of the screen, or out of the panel. */
interface Stop {
  to: KnobName | 'screen' | 'away';
  /** On the screen, in shares of its width and height. */
  spot?: readonly [number, number];
  travel: number;
  rest: number;
  /** What they type once there, on one round and on the next. */
  types?: readonly [number, number];
}

interface Pointer {
  x: number;
  y: number;
  travel: number;
  shown: boolean;
}

interface Collaborator {
  name: string;
  colour: PresenceColour;
  /** The side of the panel they come from and go back to: -1 the left, 1 the right. */
  side: -1 | 1;
  wait: number;
  stops: readonly Stop[];
  pointer: WritableSignal<Pointer>;
}

const AWAY: Pointer = { x: 0, y: 0, travel: 0, shown: false };
/** How long the panel is looked at before anyone joins, and between two rounds. */
const JOIN_AFTER = 900;
const BETWEEN_ROUNDS = 2500;
const KEYSTROKE = 230;

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A program to play with: three values to change and the screen that follows them. Until the
 * visitor touches a value, two collaborators do, as they would in an editor shared with friends.
 *
 * The screen is drawn here and not by the console: it paints what those lines paint, with the
 * console's palette and font, and the page stays free of the virtual machine.
 */
@Component({
  selector: 'nc-landing-playground',
  imports: [
    TranslocoDirective,
    MediaFrameComponent,
    NumberFieldComponent,
    PresenceFlagComponent,
    SwatchPickerComponent,
  ],
  templateUrl: './landing-playground.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LandingPlaygroundComponent {
  protected readonly screen = SCREEN;
  protected readonly palette = BUBBLEGUM_16;
  protected readonly slots = BUBBLEGUM_16.map((_, slot) => slot);
  protected readonly tone = TONE;
  protected readonly ring = RING;
  protected readonly program = PROGRAM.split('\n').map(luaTokens);

  private readonly balls = signal(12);
  private readonly speed = signal(2);
  protected readonly colour = signal(13);
  protected readonly knobs: readonly Knob[] = [
    { name: 'balls', value: this.balls, min: 1, max: 64, step: 1, ring: signal(null) },
    { name: 'speed', value: this.speed, min: 0, max: 10, step: 0.5, ring: signal(null) },
    { name: 'color', value: this.colour, min: 0, max: 15, step: 1, ring: signal(null) },
  ];

  protected readonly collaborators: readonly Collaborator[] = [
    {
      name: 'Louis',
      colour: 'sky',
      side: -1,
      wait: 0,
      pointer: signal(AWAY),
      stops: [
        { to: 'balls', travel: 1500, rest: 200, types: [24, 12] },
        { to: 'screen', spot: [0.35, 0.4], travel: 1200, rest: 1000 },
        { to: 'speed', travel: 1100, rest: 200, types: [4, 2] },
        { to: 'away', travel: 1500, rest: 0 },
      ],
    },
    {
      name: 'Théo',
      colour: 'blush',
      side: 1,
      wait: 1400,
      pointer: signal(AWAY),
      stops: [
        { to: 'screen', spot: [0.7, 0.6], travel: 1500, rest: 800 },
        { to: 'color', travel: 1300, rest: 200, types: [7, 13] },
        { to: 'screen', spot: [0.55, 0.3], travel: 1200, rest: 600 },
        { to: 'away', travel: 1500, rest: 0 },
      ],
    },
  ];

  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly panel = viewChild<ElementRef<HTMLElement>>('panel');
  private readonly canvas = viewChild<ElementRef<HTMLCanvasElement>>('canvas');
  private readonly fields = viewChildren(NumberFieldComponent, { read: ElementRef });

  private greeting: OffscreenCanvas | null = null;
  private context: CanvasRenderingContext2D | null = null;
  /** The `t` of the program: seconds, at the speed asked for. */
  private time = 0;
  /** Bumped to send the collaborators home: a round belongs to the session it started in. */
  private session = 0;
  private collaborating = false;
  /** The visitor has taken the values in hand, and keeps them. */
  private taken = false;

  /** The visitor's own change: the values are theirs from now on. */
  protected set(knob: Knob, value: number): void {
    this.dismiss();
    knob.value.set(value);
  }

  protected paint(slot: number | null): void {
    this.dismiss();
    this.colour.set(slot ?? 0);
  }

  /** Sends the collaborators home for good. */
  protected dismiss(): void {
    this.taken = true;
    this.disband();
  }

  private disband(): void {
    this.session++;
    this.collaborating = false;
    for (const collaborator of this.collaborators) {
      collaborator.pointer.update((pointer) => ({ ...pointer, travel: 200, shown: false }));
    }
    for (const knob of this.knobs) {
      knob.ring.set(null);
    }
  }

  /** The greeting as the console's own font prints it: capitals of 3 by 5 in cells of 4 by 6. */
  private drawGreeting(): OffscreenCanvas {
    const atlas = buildFontAtlas();
    const text = GREETING.toUpperCase();
    const picture = new OffscreenCanvas(text.length * FONT_WIDTH, FONT_HEIGHT);
    const context = picture.getContext('2d');
    if (context) {
      context.fillStyle = BUBBLEGUM_16[GREETING_COLOUR];
      for (let i = 0; i < text.length; i++) {
        // The atlas is one row of glyphs that starts at the space.
        const glyph = (text.charCodeAt(i) - ' '.charCodeAt(0)) * FONT_WIDTH;
        for (let y = 0; y < FONT_HEIGHT; y++) {
          for (let x = 0; x < FONT_WIDTH; x++) {
            if (atlas.data[y * atlas.width + glyph + x]) {
              context.fillRect(i * FONT_WIDTH + x, y, 1, 1);
            }
          }
        }
      }
    }
    return picture;
  }

  private draw(): void {
    this.context ??= this.canvas()?.nativeElement.getContext('2d', { alpha: false }) ?? null;
    const context = this.context;
    if (!context) {
      return;
    }
    context.fillStyle = BUBBLEGUM_16[0];
    context.fillRect(0, 0, SCREEN.width, SCREEN.height);
    context.fillStyle = BUBBLEGUM_16[this.colour()] ?? BUBBLEGUM_16[0];
    for (let i = 1; i <= this.balls(); i++) {
      const x = Math.floor(160 + Math.cos(this.time + i) * 120);
      const y = Math.floor(90 + Math.sin(this.time * 1.3 + i) * 60);
      for (let row = -RADIUS; row <= RADIUS; row++) {
        const half = Math.floor(Math.sqrt(RADIUS * RADIUS - row * row));
        context.fillRect(x - half, y + row, half * 2 + 1, 1);
      }
    }
    this.greeting ??= this.drawGreeting();
    context.drawImage(this.greeting, 4, 4);
  }

  /** Where a stop is, from the panel's corner: a little into the field or at its spot of the screen. */
  private place(collaborator: Collaborator, stop: Stop, panel: DOMRect): Pointer {
    if (stop.to === 'away') {
      const x =
        collaborator.side < 0
          ? -panel.left - 120
          : this.document.documentElement.clientWidth - panel.left + 40;
      return { x, y: panel.height / 2, travel: stop.travel, shown: true };
    }
    const target =
      stop.to === 'screen'
        ? this.canvas()?.nativeElement
        : (this.fields()[this.knobs.findIndex((knob) => knob.name === stop.to)]?.nativeElement as
            HTMLElement | undefined);
    const box = target?.getBoundingClientRect() ?? panel;
    const [across, down] = stop.spot ?? [0.65, 0.55];
    return {
      x: box.left - panel.left + box.width * across,
      y: box.top - panel.top + box.height * down,
      travel: stop.travel,
      shown: true,
    };
  }

  /** Types a number into a field one digit after the other, under the typist's colour. */
  private async type(knob: Knob, colour: PresenceColour, value: number): Promise<void> {
    const session = this.session;
    const digits = String(value);
    knob.ring.set(colour);
    for (let length = 1; length <= digits.length; length++) {
      await wait(KEYSTROKE);
      if (session !== this.session) {
        return;
      }
      knob.value.set(Number(digits.slice(0, length)));
    }
    await wait(KEYSTROKE * 2);
    if (session === this.session) {
      knob.ring.set(null);
    }
  }

  private async round(collaborator: Collaborator, turn: number): Promise<void> {
    const session = this.session;
    const panel = this.panel()?.nativeElement;
    if (!panel) {
      return;
    }
    // Set down outside the panel first, with no travel, so the first move starts from there.
    collaborator.pointer.set({
      ...this.place(
        collaborator,
        { to: 'away', travel: 0, rest: 0 },
        panel.getBoundingClientRect(),
      ),
      shown: false,
    });
    await wait(collaborator.wait + 60);
    for (const stop of collaborator.stops) {
      if (session !== this.session) {
        return;
      }
      collaborator.pointer.set(this.place(collaborator, stop, panel.getBoundingClientRect()));
      await wait(stop.travel + stop.rest);
      const knob = this.knobs.find((each) => each.name === stop.to);
      if (knob && stop.types && session === this.session) {
        await this.type(knob, collaborator.colour, stop.types[turn % 2] ?? knob.min);
      }
    }
  }

  private async collaborate(): Promise<void> {
    this.collaborating = true;
    const session = ++this.session;
    await wait(JOIN_AFTER);
    for (let turn = 0; session === this.session; turn++) {
      await Promise.all(this.collaborators.map((collaborator) => this.round(collaborator, turn)));
      await wait(BETWEEN_ROUNDS);
    }
  }

  constructor() {
    const still = signal(true);
    let frame = 0;
    let drawn = 0;
    const tick = (now: number): void => {
      // A frame that comes late counts for a twentieth of a second at most, so nothing jumps.
      this.time += (Math.min(50, now - drawn) * this.speed()) / 1000;
      drawn = now;
      this.draw();
      frame = requestAnimationFrame(tick);
    };
    const run = (running: boolean): void => {
      cancelAnimationFrame(frame);
      if (running && !still() && !this.document.hidden) {
        drawn = performance.now();
        frame = requestAnimationFrame(tick);
      }
    };

    // Where nothing moves, the screen is one frame, drawn again when a value changes.
    effect(() => {
      this.balls();
      this.colour();
      if (still() && this.canvas()) {
        this.draw();
      }
    });

    let inView = false;
    // Where there is nothing to watch with, as under a test DOM, the screen stays one frame.
    const watch =
      typeof IntersectionObserver === 'undefined'
        ? null
        : new IntersectionObserver(
            ([entry]) => {
              inView = entry?.isIntersecting ?? false;
              run(inView);
              const joined = (entry?.intersectionRatio ?? 0) >= 0.35;
              if (!joined) {
                this.disband();
              } else if (!this.taken && !still() && !this.collaborating) {
                void this.collaborate();
              }
            },
            { threshold: [0, 0.35] },
          );
    const onVisibility = (): void => {
      run(inView);
    };
    this.document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
      watch?.disconnect();
      this.document.removeEventListener('visibilitychange', onVisibility);
      cancelAnimationFrame(frame);
      this.session++;
    });
    // Read once it stands in the page: the app's own setting is marked on an ancestor.
    afterNextRender(() => {
      still.set(prefersStill(this.host));
      watch?.observe(this.host);
    });
  }
}
