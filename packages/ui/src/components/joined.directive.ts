import { Directive } from '@angular/core';

/**
 * Buttons set side by side as one strip. Ghost ones are framed by the line ghost buttons light up
 * in, a line runs between them, and nothing fills them until one is pointed at. Primary and
 * secondary ones are one frame with a line between its halves: an action and the menu beside it.
 * The cells draw all of it themselves (`ButtonDirective` knows it stands in a strip), so the strip
 * only lays them out.
 */
@Directive({
  selector: '[ncJoined]',
  host: { class: 'inline-flex items-start' },
})
export class JoinedDirective {}
