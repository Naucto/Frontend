import { computed, Injectable, signal } from '@angular/core';

import type { RuntimeHostService } from './runtime-host.service';

/**
 * The runtime the person last played, wherever it is on screen, for what reaches it from outside
 * its screen: a bug report attaching its frame and console. Several screens can be on a page at
 * once (the NET test rig beside the editor's), so a runtime claims when it is played, not when it
 * is mounted: the latest to claim is current, and its release, when its screen goes, hands back to
 * the one before. Nothing is current until a game has been played.
 */
@Injectable({ providedIn: 'root' })
export class ActiveRuntimeService {
  private readonly hosts = signal<RuntimeHostService[]>([]);
  readonly current = computed(() => this.hosts().at(-1) ?? null);

  claim(host: RuntimeHostService): void {
    this.hosts.update((hosts) => [...hosts.filter((held) => held !== host), host]);
  }

  release(host: RuntimeHostService): void {
    this.hosts.update((hosts) => hosts.filter((held) => held !== host));
  }
}
