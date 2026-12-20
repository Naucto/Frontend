import { ChangeDetectionStrategy, Component, computed, input, viewChild } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import type { EditableGame, EngineError } from '@naucto/engine';

import { CodeEditorComponent } from '../code/code-editor.component';

/** The CODE pane of a mini editor: the example's main file, with the error its game stopped on. */
@Component({
  selector: 'nc-mini-code',
  imports: [TranslocoDirective, CodeEditorComponent],
  templateUrl: './mini-code.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiniCodeComponent {
  readonly game = input.required<EditableGame>();
  readonly error = input<EngineError | null>(null);
  protected readonly file = computed(() => this.game().entryFile ?? null);
  /** What a widget types through for the reader (`typeAt`), once the file is shown. */
  readonly editor = viewChild(CodeEditorComponent);
}
