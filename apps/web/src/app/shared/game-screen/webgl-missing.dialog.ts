import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ArrowLinkDirective, ButtonDirective, DialogShellComponent } from '@naucto/ui';

export interface WebglMissingData {
  /** Opened over an editor that writes, which is told what it can still do. */
  editing: boolean;
}

/** Says that games cannot run in this browser, and what to try. */
@Component({
  selector: 'nc-webgl-missing-dialog',
  imports: [TranslocoDirective, ArrowLinkDirective, ButtonDirective, DialogShellComponent],
  templateUrl: './webgl-missing.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class WebglMissingDialog {
  protected readonly ref = inject(DialogRef);
  protected readonly data = inject<WebglMissingData>(DIALOG_DATA);
}
