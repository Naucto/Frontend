import { DOCUMENT } from '@angular/common';
import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  inject,
  input,
  viewChild,
} from '@angular/core';

/** Between the field and the panel. */
const GAP = 6;
/** The pixel shadow the panel stands on, which takes room under it too. */
const SHADOW = 6;
/** What the panel keeps clear of the window's edges. */
const EDGE = 6;

interface FieldBox {
  top: number;
  bottom: number;
  left: number;
  width: number;
}

interface SuggestPlacement {
  side: 'below' | 'above';
  left: number;
  width: number;
  /** From the window's top edge when below the field, from its bottom edge when above it. */
  offset: number;
  maxHeight: number;
}

/**
 * Where the panel goes for a field at `field` in a window `view` wide and high: as wide as the
 * field, or `minWidth` centred on it, and inside the window. It drops under the field, and goes
 * over it only when what it lists (`height`, frame included) does not fit below and there is more
 * room above.
 */
export function placeSuggestPanel(
  field: FieldBox,
  view: { width: number; height: number },
  wanted: { height: number; minWidth: number },
): SuggestPlacement {
  const width = Math.min(Math.max(field.width, wanted.minWidth), view.width - 2 * EDGE);
  const left = Math.min(
    Math.max(field.left + (field.width - width) / 2, EDGE),
    view.width - EDGE - width,
  );
  const below = view.height - EDGE - SHADOW - (field.bottom + GAP);
  const above = field.top - GAP - SHADOW - EDGE;
  return wanted.height <= below || below >= above
    ? { side: 'below', left, width, offset: field.bottom + GAP, maxHeight: Math.max(0, below) }
    : {
        side: 'above',
        left,
        width,
        offset: view.height - (field.top - GAP - SHADOW),
        maxHeight: Math.max(0, above),
      };
}

type Edges = Pick<DOMRectReadOnly, 'top' | 'bottom' | 'left' | 'right'>;

/**
 * Whether a field has scrolled wholly out of the box that scrolls it. The panel lies over the page
 * rather than inside that box, so nothing clips it there: it is hidden instead, or it would float
 * over whatever the box scrolled the field under, and take its clicks.
 */
export function scrolledOut(field: Edges, scroller: Edges): boolean {
  return (
    field.bottom <= scroller.top ||
    field.top >= scroller.bottom ||
    field.right <= scroller.left ||
    field.left >= scroller.right
  );
}

/**
 * The list that drops out of a search box.
 *
 * A frame of its own, under the box it sits in and standing off the page by a pixel shadow. Its
 * own scroll is capped, because what it lists is unbounded; a list that knows its length sets
 * `--nc-suggest-max` to the room it may take, and a `min-width` on the panel lets it overhang a
 * narrow box, centred on it.
 *
 * It is shown in the browser's top layer (a manual popover), so it is drawn over whatever follows
 * the box — a dialog's buttons, a bevel's own stacking context — and over a dialog's edge, with no
 * z-index to agree on. It stays where it is in the document, so focus, keys and `contains` work on
 * it as on any child. The top layer places it against the window, so it follows the box itself, a
 * frame at a time: the box moves with whatever lays out around it, and nothing announces that.
 */
@Component({
  selector: 'nc-suggest-panel',
  templateUrl: './suggest-panel.component.html',
  host: {
    // The popover's own defaults (centred, padded, scrolling, coloured) are reset to the frame's.
    class:
      'flat-lg bevel-fill-panel inset-auto m-0 overflow-visible p-0 text-inherit open:flex open:flex-col [filter:drop-shadow(0_6px_0_var(--nc-well))]',
    // A press in here must not take the caret out of the field: whatever watches the field for a
    // blur closes this, and the panel would be gone before the click landed on anything.
    '(mousedown)': '$event.preventDefault()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SuggestPanelComponent {
  readonly label = input('Suggestions');
  /** What the field names in `aria-controls`. */
  readonly listId = input<string>();

  private readonly list = viewChild.required<ElementRef<HTMLElement>>('list');

  constructor() {
    const panel = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const doc = inject(DOCUMENT);
    const view = doc.defaultView;
    let frame = 0;
    let measured = '';

    const follow = (field: HTMLElement, scroller: HTMLElement | null): void => {
      const box = field.getBoundingClientRect();
      const out = scroller !== null && scrolledOut(box, scroller.getBoundingClientRect());
      panel.style.visibility = out ? 'hidden' : '';
      const list = this.list().nativeElement;
      // The window without its scrollbars, which the panel must not sit under.
      const room = {
        width: doc.documentElement.clientWidth,
        height: doc.documentElement.clientHeight,
      };
      const now = [
        box.top,
        box.bottom,
        box.left,
        box.width,
        room.width,
        room.height,
        list.scrollHeight,
      ].join();
      if (now !== measured) {
        measured = now;
        const cap = parseFloat(getComputedStyle(list).maxHeight) || Infinity;
        const place = placeSuggestPanel(box, room, {
          height: Math.min(list.scrollHeight, cap) + panel.offsetHeight - list.offsetHeight,
          minWidth: parseFloat(getComputedStyle(panel).minWidth) || 0,
        });
        panel.style.left = `${String(place.left)}px`;
        panel.style.width = `${String(place.width)}px`;
        panel.style.maxHeight = `${String(place.maxHeight)}px`;
        panel.style.top = place.side === 'below' ? `${String(place.offset)}px` : 'auto';
        panel.style.bottom = place.side === 'above' ? `${String(place.offset)}px` : 'auto';
      }
      frame =
        view?.requestAnimationFrame(() => {
          follow(field, scroller);
        }) ?? 0;
    };

    afterNextRender(() => {
      // Without a top layer (an older browser, jsdom) the panel stays in the flow under the box,
      // pushing what follows down rather than hiding under it.
      if (!('showPopover' in panel)) {
        return;
      }
      // The box is what the panel sits in; an element drawn as `contents` has no box of its own.
      let field = panel.parentElement;
      while (field && getComputedStyle(field).display === 'contents') {
        field = field.parentElement;
      }
      panel.popover = 'manual';
      panel.showPopover();
      if (!field) {
        return;
      }
      // The nearest box that scrolls the field is what may carry it out of view.
      let scroller = field.parentElement;
      while (scroller) {
        const { overflowX, overflowY } = getComputedStyle(scroller);
        if (/auto|scroll/.test(`${overflowX} ${overflowY}`)) {
          break;
        }
        scroller = scroller.parentElement;
      }
      follow(field, scroller);
    });
    inject(DestroyRef).onDestroy(() => {
      view?.cancelAnimationFrame(frame);
    });
  }
}
