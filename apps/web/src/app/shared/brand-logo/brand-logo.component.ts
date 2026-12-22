import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

import { BRAND_LOGOS, type BrandName } from './brand-logos';

/**
 * Another brand's logo as that brand publishes it, 24px high. It stands in pure black or white and
 * takes no ink from what holds it, so a button lit under the pointer leaves it as it is.
 *
 * Kept out of the kit, whose icons are Naucto's own and drawn on its pixel.
 */
@Component({
  selector: 'nc-brand-logo',
  templateUrl: './brand-logo.component.html',
  host: { class: 'inline-flex text-brand-ink' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class BrandLogoComponent {
  readonly name = input.required<BrandName>();
  protected readonly logo = computed(() => BRAND_LOGOS[this.name()]);
}
