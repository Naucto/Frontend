import { Directive, output, signal } from '@angular/core';

/**
 * Takes files dropped on its element. While files are held over it, `over()` is true and the
 * element carries `data-drop-over`, so what it holds can show it is ready to take them, as a floppy
 * opens. A drag that carries no file (a selection of text, a link) passes over it unseen.
 *
 * What the files are is the caller's to decide; the zone only hands them on.
 */
@Directive({
  selector: '[ncDropZone]',
  exportAs: 'ncDropZone',
  host: {
    '[attr.data-drop-over]': 'over() ? "" : null',
    '(dragenter)': 'enter($event)',
    '(dragover)': 'hold($event)',
    '(dragleave)': 'leave($event)',
    '(drop)': 'drop($event)',
  },
})
export class DropZoneDirective {
  readonly dropped = output<File[]>();
  private readonly held = signal(false);
  readonly over = this.held.asReadonly();
  /** Enter and leave fire for every child crossed, so the zone counts them. */
  private depth = 0;

  private carriesFiles(event: DragEvent): boolean {
    return event.dataTransfer?.types.includes('Files') ?? false;
  }

  protected enter(event: DragEvent): void {
    if (!this.carriesFiles(event)) {
      return;
    }
    event.preventDefault();
    this.depth++;
    this.held.set(true);
  }

  protected hold(event: DragEvent): void {
    if (!this.carriesFiles(event) || !event.dataTransfer) {
      return;
    }
    // Without it the browser refuses the drop and opens the file in the tab instead.
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  protected leave(event: DragEvent): void {
    if (!this.carriesFiles(event)) {
      return;
    }
    this.depth = Math.max(0, this.depth - 1);
    this.held.set(this.depth > 0);
  }

  protected drop(event: DragEvent): void {
    if (!this.carriesFiles(event)) {
      return;
    }
    event.preventDefault();
    this.depth = 0;
    this.held.set(false);
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length) {
      this.dropped.emit(files);
    }
  }
}
