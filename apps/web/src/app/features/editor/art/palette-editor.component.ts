import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { hexToRgb } from '@naucto/engine';
import { closedBy, SliderComponent } from '@naucto/ui';

let nextId = 0;

/** Edits one palette slot: hex field plus R/G/B sliders. */
@Component({
  selector: 'nc-palette-editor',
  imports: [SliderComponent],
  templateUrl: './palette-editor.component.html',
  host: { class: 'block' },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class PaletteEditorComponent {
  readonly colours = input.required<readonly string[]>();
  readonly slot = input(0);
  readonly slotLabel = input('Slot');
  readonly hexLabel = input('Hex colour');
  readonly colourChange = output<{ slot: number; hex: string }>();
  protected readonly String = String;
  /** Names the R, G and B sliders as one group after the slot they edit. */
  protected readonly slotId = `nc-palette-slot-${String(nextId++)}`;
  /** The hex field is drawn here and not by the kit, so it asks the scope itself. */
  protected readonly closed = closedBy(() => false);
  protected readonly hex = computed(() => this.colours()[this.slot()] ?? '#000000');
  protected readonly rgb = computed(() => hexToRgb(this.hex()));
  protected readonly digits = computed(() => this.hex().slice(1).toUpperCase());

  protected pad(value: number): string {
    return String(value).padStart(2, '0');
  }

  protected onHex(event: Event): void {
    const raw = (event.target as HTMLInputElement).value.trim().replace(/^#/, '');
    if (!/^[0-9a-fA-F]{6}$/.test(raw)) {
      (event.target as HTMLInputElement).value = this.digits();
      return;
    }
    this.colourChange.emit({ slot: this.slot(), hex: `#${raw.toLowerCase()}` });
  }

  protected onChannel(i: number, value: number): void {
    const rgb = [...this.rgb()];
    rgb[i] = Math.max(0, Math.min(255, Math.round(value)));
    const hex = `#${rgb.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
    this.colourChange.emit({ slot: this.slot(), hex });
  }
}
