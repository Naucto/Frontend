import {
  ChangeDetectionStrategy,
  Component,
  effect,
  type ElementRef,
  inject,
  input,
  output,
  signal,
  viewChild,
} from '@angular/core';
import { TranslocoDirective } from '@jsverse/transloco';
import {
  ButtonDirective,
  ChangeChipComponent,
  type ChangeKind,
  CountBadgeComponent,
  InputDirective,
  LooksOnlyDirective,
  MarkComponent,
  OptionDirective,
  PopoverDirective,
  PopoverPanelComponent,
  type PresenceDot,
  PresenceDotsComponent,
  TooltipDirective,
} from '@naucto/ui';

import { EditorModeService } from '../../../../shared/editing/editor-mode.service';

export interface PickerItem {
  key: string;
  number: string;
  name: string;
  swatch?: string;
  free?: boolean;
  canDuplicate?: boolean;
  canRemove?: boolean;
  /** How it differs in diff mode, drawn at the end of its row. */
  change?: ChangeKind;
  /** How many changes it holds, which its button says once it is picked. */
  changes?: number;
  /** Listed for its decision to be taken back: refused, or gone. */
  gone?: boolean;
}

@Component({
  selector: 'nc-sound-picker',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    InputDirective,
    LooksOnlyDirective,
    ChangeChipComponent,
    CountBadgeComponent,
    MarkComponent,
    OptionDirective,
    PopoverDirective,
    PopoverPanelComponent,
    PresenceDotsComponent,
    TooltipDirective,
  ],
  templateUrl: './sound-picker.component.html',
  host: { class: 'flex min-w-0 shrink' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SoundPickerComponent {
  readonly title = input.required<string>();
  readonly addLabel = input.required<string>();
  readonly items = input.required<readonly PickerItem[]>();
  readonly current = input.required<PickerItem>();
  readonly maxName = input(24);
  readonly peersOf = input<(key: string) => readonly PresenceDot[]>(() => []);
  readonly picked = output<string>();
  readonly created = output();
  readonly duplicated = output<string>();
  readonly removed = output<string>();
  readonly renamed = output<{ key: string; name: string }>();

  private readonly mode = inject(EditorModeService);
  protected readonly renaming = signal<string | null>(null);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  constructor() {
    effect(() => {
      const element = this.field()?.nativeElement;
      if (element) {
        element.focus();
        element.select();
      }
    });
  }

  protected press(item: PickerItem): void {
    if (item.key === this.current().key) {
      if (this.mode.canWrite()) {
        this.renaming.set(item.key);
      }
      return;
    }
    this.renaming.set(null);
    this.picked.emit(item.key);
  }

  protected commit(key: string, name: string): void {
    if (this.renaming() !== key) {
      return;
    }
    this.renaming.set(null);
    this.renamed.emit({ key, name: name.trim() });
  }

  protected cancel(): void {
    this.renaming.set(null);
  }
}
