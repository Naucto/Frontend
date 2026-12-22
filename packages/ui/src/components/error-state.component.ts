import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  input,
  output,
} from '@angular/core';

import { type IconName } from '../icons/glyphs';
import { ButtonDirective } from './button.directive';
import { IconComponent } from './icon.component';

/**
 * A request that failed, said out loud.
 *
 * This is deliberately *not* `nc-empty-state` with a flag: "there is nothing here" and "we could not
 * find out whether there is anything here" are different facts, and collapsing them is how an outage
 * ends up rendering as "No games yet — be the first." It shares the empty state's column so the two
 * read at the same rhythm, and adds what an error needs: a live region, a hot icon when the failure
 * is hard, and a retry.
 */
@Component({
  selector: 'nc-error-state',
  imports: [IconComponent, ButtonDirective],
  templateUrl: './error-state.component.html',
  host: {
    class: 'flex flex-col items-center justify-center text-center',
    '[class]': "boxed() ? 'gap-0.75 px-2' : 'gap-[10px] px-3 py-[36px]'",
    role: 'alert',
    'aria-live': 'polite',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ErrorStateComponent {
  readonly icon = input<IconName>('alert');
  readonly title = input.required<string>();
  readonly hint = input<string>();
  /**
   * The rank of the title: 1 where the state is the whole page and nothing else names it, 2 where
   * it stands for a section of the page, right under its h1, and 3 inside a section that has a
   * heading of its own.
   */
  readonly level = input<1 | 2 | 3>(3);
  /** Renders the retry button when set; the caller owns what retrying means. */
  readonly retryLabel = input<string>();
  /** `hot` for a hard failure, `neutral` for one the reader can shrug at. */
  readonly tone = input<'neutral' | 'hot'>('hot');
  /**
   * The state is laid over a box whose size is set by something else, such as a game's picture. It
   * adds no height of its own, reads wider, and gives up its icon and a step of its title where the
   * box is small. It measures its nearest ancestor marked `@container-[size]`, which the caller sets.
   */
  readonly boxed = input(false, { transform: booleanAttribute });
  readonly retry = output();
  protected readonly iconClass = computed(() => {
    const tone = this.tone() === 'hot' ? 'bevel-edge-hot text-hot-ink' : 'text-ink-4';
    return this.boxed()
      ? `${tone} mb-[2px] hidden [@container(min-height:260px)]:flex`
      : `${tone} mb-[6px] flex`;
  });
  protected readonly titleClass = computed(() =>
    this.boxed()
      ? 'font-display text-ui leading-[1.25] text-balance text-ink [@container(min-width:400px)]:text-title'
      : 'font-display text-title text-ink',
  );
}
