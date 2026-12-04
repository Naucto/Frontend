import { DestroyRef, Directive, ElementRef, inject, signal } from '@angular/core';
import { prefersStill } from '@naucto/ui';

/** The share of the window a section fills before its parts arrive, and under which they leave. */
const ARRIVES_AT = 0.3;
const LEAVES_UNDER = 0.12;
/** How long after a block the next part starts. */
const STAGGER = 150;
/** A text is printed in 90 ms and 12 more a character, and never longer than this. */
const PRINT_BASE = 90;
const PRINT_PER_CHARACTER = 12;
const PRINT_LONGEST = 520;
/** The next text starts once this share of the one before is printed. */
const OVERLAP = 0.7;
/** A frame is held this long, so the glyphs flicker rather than blur. */
const HELD = 30;
/** How many characters behind the cursor are still garbled. */
const TAIL = 8;
/** Glyphs of about one width in the kit's faces, so a line keeps its breaks while it is garbled. */
const GLYPHS = '#%&@$80X';
const CURSOR = '_';
const BLANK = ' ';
const DITHER = 'dither-in-fine';

/**
 * One frame of a text being printed: itself up to `TAIL` characters behind `head`, garbled from
 * there to the cursor, blank past it. A blank is a no-break space and a real space stays one, so
 * the line breaks where the finished text does.
 */
export function printed(text: string, head: number, glyph: () => string): string {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const char = text.charAt(i);
    if (/\s/.test(char) || head - i > TAIL) {
      out += char;
    } else if (i > head) {
      out += BLANK;
    } else {
      out += i === head ? CURSOR : glyph();
    }
  }
  return out;
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * A section of the landing page. It says how much of the window it fills, which is what the side
 * navigation draws, and plays its parts in when it arrives: every `[data-reveal]` under it, in the
 * order of the document. A `text` part is printed by a cursor that leaves garbled glyphs behind
 * it; a `block` part comes through the kit's dither. Scrolled away, the parts are put away again.
 *
 * The page's stylesheet hides a part until it is `[data-shown]`. A text is printed on a copy laid
 * over it, hidden from a screen reader, so what is read and what is searched is never the garble.
 * Where motion is reduced nothing is hidden and nothing plays.
 */
@Directive({ selector: 'section[ncLandingSection]', exportAs: 'ncLandingSection' })
export class LandingSectionDirective {
  readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  /** From 0 to 1, in fifths: the share of the window it fills, or of itself when it is shorter. */
  readonly share = signal(0);

  private run = 0;
  private arrived = false;
  private readonly copies = new Set<HTMLElement>();

  private dither(part: HTMLElement): void {
    const settled = (event: AnimationEvent): void => {
      if (event.target === part) {
        part.classList.remove(DITHER);
        part.removeEventListener('animationend', settled);
      }
    };
    part.addEventListener('animationend', settled);
    part.classList.add(DITHER);
    part.setAttribute('data-shown', '');
  }

  /** Prints a text part; `mostly` is when the next text may start, `done` when it is all there. */
  private print(part: HTMLElement, run: number): { mostly: Promise<void>; done: Promise<void> } {
    const copy = part.cloneNode(true) as HTMLElement;
    copy.removeAttribute('data-reveal');
    copy.setAttribute('aria-hidden', 'true');
    Object.assign(copy.style, {
      position: 'absolute',
      left: `${String(part.offsetLeft)}px`,
      top: `${String(part.offsetTop)}px`,
      width: `${String(part.offsetWidth)}px`,
      margin: '0',
      pointerEvents: 'none',
    });
    const walker = this.element.ownerDocument.createTreeWalker(copy, NodeFilter.SHOW_TEXT);
    const texts: { node: Node; text: string; from: number }[] = [];
    let length = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.nodeValue ?? '';
      texts.push({ node, text, from: length });
      node.nodeValue = printed(text, -1, () => BLANK);
      length += text.length;
    }
    part.after(copy);
    this.copies.add(copy);

    const duration = Math.min(PRINT_LONGEST, PRINT_BASE + length * PRINT_PER_CHARACTER);
    const glyph = (): string => GLYPHS.charAt(Math.floor(Math.random() * GLYPHS.length));
    const done = new Promise<void>((resolve) => {
      let started = 0;
      let drawn = 0;
      const step = (now: number): void => {
        started ||= now;
        const progress = (now - started) / duration;
        if (run !== this.run) {
          resolve();
          return;
        }
        if (progress >= 1) {
          copy.remove();
          this.copies.delete(copy);
          part.setAttribute('data-shown', '');
          resolve();
          return;
        }
        if (now - drawn > HELD) {
          drawn = now;
          const head = Math.floor(progress * (length + TAIL));
          for (const { node, text, from } of texts) {
            node.nodeValue = printed(text, head - from, glyph);
          }
        }
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    return { mostly: Promise.race([done, wait(duration * OVERLAP)]), done };
  }

  private async arrive(): Promise<void> {
    const run = ++this.run;
    const parts = [...this.element.querySelectorAll<HTMLElement>('[data-reveal]')];
    for (const [i, part] of parts.entries()) {
      if (part.dataset.reveal === 'text') {
        const printing = this.print(part, run);
        await (parts[i + 1]?.dataset.reveal === 'text' ? printing.mostly : printing.done);
      } else {
        this.dither(part);
        await wait(STAGGER);
      }
      if (run !== this.run) {
        return;
      }
    }
  }

  private leave(): void {
    this.run++;
    for (const copy of this.copies) {
      copy.remove();
    }
    this.copies.clear();
    for (const part of this.element.querySelectorAll('[data-reveal][data-shown]')) {
      part.removeAttribute('data-shown');
      part.classList.remove(DITHER);
    }
  }

  constructor() {
    // Where there is nothing to watch with, as under a test DOM, the section stays as it is.
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) {
          return;
        }
        const room = Math.min(
          entry.boundingClientRect.height,
          entry.rootBounds?.height ?? entry.boundingClientRect.height,
        );
        const share = room ? Math.min(1, entry.intersectionRect.height / room) : 0;
        this.share.set(Math.round(share * 5) / 5);
        if (prefersStill(this.element)) {
          return;
        }
        if (share >= ARRIVES_AT && !this.arrived) {
          this.arrived = true;
          void this.arrive();
        } else if (share < LEAVES_UNDER && this.arrived) {
          this.arrived = false;
          this.leave();
        }
      },
      { threshold: Array.from({ length: 21 }, (_, i) => i / 20) },
    );
    observer.observe(this.element);
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
      this.run++;
    });
  }
}
