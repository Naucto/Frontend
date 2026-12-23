import { DIALOG_DATA, DialogRef } from '@angular/cdk/dialog';
import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import { ButtonDirective, DialogShellComponent } from '@naucto/ui';

export interface LinkedElsewhereDialogData {
  provider: string;
}

/** Says why an outside account was not linked: it already opens another Naucto account. */
@Component({
  selector: 'nc-linked-elsewhere-dialog',
  imports: [TranslocoDirective, ButtonDirective, DialogShellComponent],
  templateUrl: './linked-elsewhere.dialog.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class LinkedElsewhereDialog {
  protected readonly provider = inject<LinkedElsewhereDialogData>(DIALOG_DATA).provider;
  protected readonly ref = inject<DialogRef>(DialogRef);
}
