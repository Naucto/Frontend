import { Directive } from '@angular/core';

/**
 * What a strip of small tabs opens: a raised frame open at the top, so the strip's rule is its top
 * edge and the chosen tab, raised too, opens into it as a folder's tab does.
 */
@Directive({
  selector: '[ncTabPanel]',
  host: { class: 'block flat-sm bevel-open-t bevel-fill-raised bevel-edge-line-strong p-[6px]' },
})
export class TabPanelDirective {}
