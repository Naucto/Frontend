import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  input,
  model,
  output,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonDirective, MarkComponent, type TabItem, TabsComponent } from '@naucto/ui';

/**
 * The frame both mini editors are drawn in: the tabs and Reset on top, then the pane the tab opens
 * (`[pane]`) beside a column of what runs (`[side]`). Laid out by the widget's own width, which the
 * host gives as an `@container`: wide, the column stands right of the pane (A); narrow, it comes
 * first, over the tabs (B), so a page reads either way in the article column and on a phone. Not
 * `wide`, the column is `--mini-screen` across where a page with more room sets it.
 */
@Component({
  selector: 'nc-mini-frame',
  imports: [TranslocoDirective, ButtonDirective, MarkComponent, TabsComponent],
  templateUrl: './mini-frame.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiniFrameComponent<T extends string> {
  readonly tabs = input.required<readonly TabItem<T>[]>();
  readonly tab = model.required<T>();
  /** A column of 1.5× screens once the widget is wide enough to keep a pane beside it. */
  readonly wide = input(false, { transform: booleanAttribute });
  /** Reset was pressed: the widget builds its example again. */
  readonly rebuild = output();
}
