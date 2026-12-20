import { Injectable } from '@angular/core';

/**
 * The file My games hands to `/games/import`. It is held in memory and taken once, so a reload of
 * the import page finds nothing and goes back to My games rather than import a file twice.
 */
@Injectable({ providedIn: 'root' })
export class PendingImport {
  private file: File | null = null;

  hand(file: File): void {
    this.file = file;
  }

  take(): File | null {
    const file = this.file;
    this.file = null;
    return file;
  }
}
