import { Injectable, signal } from '@angular/core';

/**
 * \n * A request to show the docs for a symbol, held until a doc pane is there to act on it.\n *\n
 * * A counter rides along with each request, so asking for the same symbol twice still moves the
 * pane.\n
 */
@Injectable({ providedIn: 'root' })
export class DocRequestService {
  private readonly request = signal<{ name: string | null; nonce: number }>({
    name: null,
    nonce: 0,
  });
  private readonly searchAsked = signal(false);

  readonly requested = this.request.asReadonly();
  /** Whether the search box is to take the caret (Ctrl-K), until the pane says it has. */
  readonly searchFocus = this.searchAsked.asReadonly();

  show(name: string): void {
    this.request.update((current) => ({ name, nonce: current.nonce + 1 }));
  }

  focusSearch(): void {
    this.searchAsked.set(true);
  }

  searchFocused(): void {
    this.searchAsked.set(false);
  }
}
