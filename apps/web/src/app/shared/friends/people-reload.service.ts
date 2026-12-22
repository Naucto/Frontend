import { DestroyRef, inject, Injectable, signal } from '@angular/core';
import { type Query, QueryClient } from '@tanstack/angular-query-experimental';

import { AuthStore } from '../../core/auth/auth.store';

/**
 * The first word of the keys that name nobody but the account itself (`qk`), and of the pictures
 * people have, which a block hides from nobody. Everything else is read again, so a new query is
 * covered without being listed anywhere.
 */
const NOBODY_ELSE: ReadonlySet<unknown> = new Set([
  'me',
  'password-policy',
  'ai-device',
  'project',
  'user',
]);

const holdsPeople = (query: Query): boolean => !NOBODY_ELSE.has(query.queryKey[0]);

/** Who blocked or unblocked, so a tab signed in as somebody else keeps what it holds. */
interface ReloadMessage {
  account: string | null;
}

/**
 * Has the server asked again for everything that shows people, once it changed who the account
 * sees. No screen takes a person out by itself: what is on screen is read again, what is only
 * remembered is forgotten, and the other tabs of the browser do the same. Presence needs nothing
 * from here, since the server takes it back over the socket.
 */
@Injectable({ providedIn: 'root' })
export class PeopleReload {
  private readonly auth = inject(AuthStore);
  private readonly queries = inject(QueryClient);
  private readonly channel =
    typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('naucto-people');

  /** How many times it ran, for whatever holds people outside the queries. */
  readonly runs = signal(0);

  private async run(): Promise<void> {
    this.runs.update((runs) => runs + 1);
    // An answer already on its way was given before the change.
    await this.queries.cancelQueries({ predicate: holdsPeople });
    this.queries.removeQueries({ type: 'inactive', predicate: holdsPeople });
    await this.queries.invalidateQueries({ predicate: holdsPeople });
  }

  constructor() {
    if (this.channel) {
      this.channel.onmessage = ({ data }: MessageEvent<ReloadMessage>): void => {
        if (data.account === this.auth.userId()) {
          void this.run();
        }
      };
    }
    inject(DestroyRef).onDestroy(() => this.channel?.close());
  }

  async reload(): Promise<void> {
    this.channel?.postMessage({ account: this.auth.userId() } satisfies ReloadMessage);
    await this.run();
  }
}
