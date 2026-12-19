import { booleanAttribute, computed, Directive, input } from '@angular/core';

const BASE = 'link-arrow inline-flex w-fit cursor-pointer';
/** A link standing on its own line: the gold words in capitals. */
const STANDING = 'items-center text-label leading-[1.5] tracking-wide text-gold-ink uppercase';
/** A link among other words keeps their case, size and colour; its arrow sits on their baseline. */
const PLAIN = 'items-baseline';

/**
 * A text link: the words underlined, the arrow after them (`link-arrow` in `tokens.css`, which
 * the documentation's links take as well). It puts no `href` of its own, so `routerLink` or
 * `href` sit on the same `<a>`; on a `button` it is an action written as a link, as the footer's
 * Feedback is.
 *
 * It is a flex box so that the space a template leaves inside the element around its words is
 * dropped, and the underline stops at the last word. It stays still on hover, as the design's
 * links do: the glare belongs to coloured calls to action.
 */
@Directive({
  selector: 'a[ncArrowLink], button[ncArrowLink]',
  host: { '[class]': 'classes()' },
})
export class ArrowLinkDirective {
  /** Among other words, or in a list of them, rather than standing on its own line. */
  readonly plain = input(false, { transform: booleanAttribute });

  protected readonly classes = computed(() => `${BASE} ${this.plain() ? PLAIN : STANDING}`);
}
