import {
  booleanAttribute,
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  input,
  linkedSignal,
  signal,
  untracked,
  viewChildren,
} from '@angular/core';
import { TranslocoDirective, TranslocoService } from '@jsverse/transloco';
import {
  exampleGame,
  LocalNetUi,
  LocalRoom,
  netPermissionsOf,
  type PlayerNumber,
  type RoomMessage,
} from '@naucto/engine';
import {
  ButtonDirective,
  IconComponent,
  JoinedDirective,
  LcdComponent,
  MarkComponent,
  SliderComponent,
  StatComponent,
  type TabItem,
  TableDirective,
  ToggleComponent,
} from '@naucto/ui';

import { EditorModeService } from '../editing/editor-mode.service';
import { injectAutoRun } from '../game-screen/auto-run';
import { ConsoleLinesComponent } from '../game-screen/console-lines.component';
import { MiniCodeComponent } from './mini-code.component';
import type { MiniExample } from './mini-editor.component';
import { MiniFrameComponent } from './mini-frame.component';
import { MiniSeatComponent } from './mini-seat.component';
import { injectOnScreen } from './on-screen';

type MiniNetTab = 'code' | 'net';

/**
 * The keys a bot holds for a player nobody plays, from what that player's own copy of `net.state`
 * holds: what the reader sees it react to is what reached it.
 */
export type MiniNetBot = (seat: {
  host: boolean;
  /** The player's number, as the game reads it with `net.id()`. */
  player: number;
  values: Readonly<Record<string, unknown>>;
}) => readonly string[];

/** A multiplayer example, and what plays the players the reader leaves alone. */
export interface MiniNetExample extends MiniExample {
  bot?: MiniNetBot;
}

/** A message that crossed the line, as the NET tab lists it. */
interface WireLine {
  id: number;
  from: PlayerNumber;
  to: PlayerNumber;
  what: string;
  /** Lost on the way and sent again. */
  resent: boolean;
}

/** One path of `net.state` as each player holds it. */
interface StateRow {
  path: string;
  host: string;
  copy: string;
}

/** The keys the multiplayer tutorials (Pong, Tag, Coin Rush) host and join on, from their menu. */
const HOST_KEY = 'h';
const JOIN_KEY = 'j';
/** Long enough to see the menu the reader would have pressed through. */
const HOST_AFTER_MS = 600;
const JOIN_AFTER_MS = 1200;
/**
 * A key pressed for the reader is held until the player is in the session: a game reads its keys
 * once a step, and a busy page may step less often than a tap lasts. Let go after this all the
 * same, for a game that never opens one.
 */
const PRESS_MS = 3000;
/** A bot looks again at what its player holds this often: a paddle moves a few pixels a step. */
const BOT_MS = 30;
/** The NET tab, the seats' roles and the counts are read this often, not at every message. */
const READ_MS = 150;
const LOG_LINES = 4;
const OUTPUT_LINES = 5;
/** A line as a player's connection starts: a few tens of milliseconds, nothing lost. */
const START_LATENCY = 30;

/**
 * A value as Lua code would write it, a number to `digits` decimals. A lock or a queue, which a
 * session shows as `{ lock: owner }` or `{ queue: [...] }`, reads as `lock(owner)` or `queue(n)`;
 * anything else no scalar is, as its JSON.
 */
function shown(value: unknown, digits: number): string {
  if (typeof value === 'number') {
    return String(Math.round(value * 10 ** digits) / 10 ** digits);
  }
  if (value === undefined) {
    return 'nil';
  }
  if (typeof value === 'object' && value !== null) {
    if ('lock' in value) {
      return `lock(${shown(value.lock ?? undefined, 0)})`;
    }
    if ('queue' in value && Array.isArray(value.queue)) {
      return `queue(${String(value.queue.length)})`;
    }
  }
  return JSON.stringify(value);
}

/**
 * What a message carries, in the words of the session that sent it: its kind, then the paths it
 * sets. The shape is `SharedTableSession`'s, read with care, since `RoomMessage.data` is only the
 * copy the receiver gets.
 */
function wireText(data: unknown): string {
  if (typeof data !== 'object' || data === null) {
    return '';
  }
  const { kind, name, ops, entries } = data as Record<string, unknown>;
  const changes: unknown[] = Array.isArray(ops) ? ops : Array.isArray(entries) ? entries : [];
  const sets = changes
    .filter(
      (op): op is { path: string; value?: unknown } =>
        typeof op === 'object' &&
        op !== null &&
        typeof (op as { path?: unknown }).path === 'string',
    )
    .map((op) => ('value' in op ? `${op.path}=${shown(op.value, 1)}` : op.path));
  return [kind, name, ...sets].filter((part) => typeof part === 'string').join(' ');
}

/**
 * The mini editor of a multiplayer example: its code, and two players running it against each
 * other on one page, each with a screen and an engine of its own, the real `net` API between them
 * over a line held in the page (a `LocalRoom`) whose latency and losses the reader sets. The NET
 * tab shows the line, the first player's `net.state` beside the second's copy, and what crosses.
 *
 * The players are put in a session the way the tutorials' code asks, so it runs unchanged: H is
 * pressed on the first screen and J on the second, each time the games start from their menu. A
 * bot plays each player whose screen does not have the keyboard; a click on a screen gives it.
 * Everything else is `nc-mini-editor`'s: a game of its own, nothing saved, Reset builds it again,
 * played once first seen and paused while away.
 */
@Component({
  selector: 'nc-mini-net-editor',
  imports: [
    TranslocoDirective,
    ButtonDirective,
    IconComponent,
    JoinedDirective,
    LcdComponent,
    MarkComponent,
    SliderComponent,
    StatComponent,
    TableDirective,
    ToggleComponent,
    ConsoleLinesComponent,
    MiniCodeComponent,
    MiniFrameComponent,
    MiniSeatComponent,
  ],
  providers: [EditorModeService],
  templateUrl: './mini-net-editor.component.html',
  host: {
    // Out of the article's measure into the margin on its right, up to the width of 1.5× screens
    // beside a pane, and never over the doc tree on its left.
    class: 'block @container lg:w-[max(100%,min(1080px,calc(100vw-360px)))]',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MiniNetEditorComponent {
  readonly example = input.required<MiniNetExample>();
  readonly autoplay = input(true, { transform: booleanAttribute });

  private readonly i18n = inject(TranslocoService);
  protected readonly outputLines = OUTPUT_LINES;

  protected readonly game = linkedSignal(() => exampleGame(this.example()));
  protected readonly tab = signal<MiniNetTab>('code');
  protected readonly tabItems = computed<TabItem<MiniNetTab>[]>(() =>
    (['code', 'net'] as const).map((value) => ({
      value,
      label: this.i18n.translate(`miniEditor.tab.${value}`),
    })),
  );
  protected readonly autoRun = signal(true);

  protected readonly latency = signal(START_LATENCY);
  /** In percent. */
  protected readonly loss = signal(0);
  /** One room per game: Reset opens another, Restart starts a session over in the same one. */
  private readonly room = computed(() => {
    this.game();
    // Its line is set by the effect that follows the sliders.
    return untracked(() => new LocalRoom());
  });
  protected readonly netUis = computed(() => {
    const room = this.room();
    const permissions = netPermissionsOf(this.game());
    return [new LocalNetUi(room, permissions), new LocalNetUi(room, permissions)] as const;
  });

  protected readonly seats = viewChildren(MiniSeatComponent);
  protected readonly runtimes = computed(() => this.seats().map((seat) => seat.runtime));
  protected readonly running = computed(() =>
    this.runtimes().some((runtime) => runtime.state() === 'running'),
  );
  /** No WebGL2 here: neither game can run, so the transport does nothing. */
  protected readonly unsupported = computed(() =>
    this.runtimes().some((runtime) => runtime.unsupported()),
  );
  protected readonly firstError = computed(
    () =>
      this.runtimes()
        .find((runtime) => runtime.error())
        ?.error() ?? null,
  );

  protected readonly roles = signal<readonly ('host' | 'joined' | null)[]>([null, null]);
  protected readonly counts = signal({ sent: 0, resent: 0 });
  protected readonly stateRows = signal<readonly StateRow[]>([]);
  protected readonly log = signal<readonly WireLine[]>([]);

  protected readonly onScreen = injectOnScreen(
    () => this.runtimes(),
    () => this.autoplay(),
  );
  private readonly script = new Set<ReturnType<typeof setTimeout>>();
  /** The key held for each player to put them in the session, and until when. */
  private pressing: ({ key: string; until: number } | null)[] = [null, null];
  /** What crossed the line of the current room lately, newest last. */
  private wire: WireLine[] = [];
  private wireId = 0;

  constructor() {
    effect((onCleanup) => {
      const game = this.game();
      onCleanup(() => {
        game.destroy();
      });
    });
    effect((onCleanup) => {
      const room = this.room();
      this.wire = [];
      this.log.set([]);
      const stopListening = room.onMessage((message: RoomMessage) => {
        this.wireId += 1;
        this.wire = [
          ...this.wire.slice(1 - LOG_LINES),
          {
            id: this.wireId,
            from: message.from,
            to: message.to,
            what: wireText(message.data),
            resent: message.lost > 0,
          },
        ];
      });
      onCleanup(() => {
        stopListening();
        room.destroy();
      });
    });
    effect(() => {
      const loss = this.loss();
      const latency = this.latency();
      this.room().setLine({ latency, jitter: Math.round(latency / 5), loss: loss / 100 });
    });

    // Both are one example: started together, and put back in a session whenever they run again.
    effect((onCleanup) => {
      const runtimes = this.runtimes();
      const started = (): void => {
        for (const other of runtimes) {
          if (other.state() === 'idle') {
            other.play();
          }
        }
        this.enterSession();
      };
      const stops = runtimes.map((runtime) =>
        runtime.onStateChange((state) => {
          if (state === 'running') {
            started();
          }
        }),
      );
      // The seats are known after their screens mount, and a screen may start its game as it does.
      untracked(() => {
        if (runtimes.some((runtime) => runtime.state() === 'running')) {
          started();
        }
      });
      onCleanup(() => {
        for (const stop of stops) {
          stop();
        }
      });
    });

    for (const seat of [0, 1]) {
      injectAutoRun(
        () => this.game().codeFiles,
        () => this.runtimes()[seat],
        this.autoRun,
        (reloaded) => {
          this.onScreen.keepHidden(reloaded);
        },
      );
    }

    effect((onCleanup) => {
      if (!this.onScreen.visible()) {
        return;
      }
      const reading = setInterval(() => {
        this.readNet();
      }, READ_MS);
      const keys = setInterval(() => {
        this.pressKeys();
      }, BOT_MS);
      onCleanup(() => {
        clearInterval(reading);
        clearInterval(keys);
      });
    });
    inject(DestroyRef).onDestroy(() => {
      this.clearScript();
    });
  }

  private readNet(): void {
    this.log.set([...this.wire].reverse());
    const { sent, dropped } = this.room().stats;
    this.counts.set({ sent, resent: dropped });
    const sessions = this.netUis().map((netUi) => netUi.session);
    this.roles.set(
      sessions.map((session) => (session ? (session.isHost ? 'host' : 'joined') : null)),
    );
    const [host = {}, copy = {}] = sessions.map((session) => session?.values() ?? {});
    // By path, as a tree reads: a table's leaves stay together, wherever the game first wrote them.
    const paths = [...new Set([...Object.keys(host), ...Object.keys(copy)])].sort();
    this.stateRows.set(
      paths.map((path) => ({ path, host: shown(host[path], 0), copy: shown(copy[path], 0) })),
    );
  }

  /**
   * What is held for each player: the key that puts it in the session, whichever screen has the
   * keyboard (a click on one, or its own Play, gives it), then the bot's for a screen without it.
   */
  private pressKeys(): void {
    const bot = this.example().bot;
    this.seats().forEach((seat, index) => {
      const session = this.netUis()[index]?.session;
      const pressing = this.pressing[index];
      if (pressing && !session && Date.now() < pressing.until) {
        seat.hold([pressing.key]);
        return;
      }
      this.pressing[index] = null;
      if (seat.focused()) {
        // The key that put it in the session is let go; the reader's own keys are theirs.
        if (pressing) {
          seat.hold([]);
        }
        return;
      }
      seat.hold(
        bot && session && seat.runtime.state() === 'running'
          ? bot({ host: session.isHost, player: session.selfPlayer, values: session.values() })
          : [],
      );
    });
  }

  private clearScript(): void {
    for (const timer of this.script) {
      clearTimeout(timer);
    }
    this.script.clear();
    this.pressing = [null, null];
  }

  /** H on the first screen, then J on the second, as the reader would from the games' menu. */
  private enterSession(): void {
    this.clearScript();
    const press = (index: number, key: string, after: number): void => {
      const timer = setTimeout(() => {
        this.script.delete(timer);
        if (this.seats()[index]?.runtime.state() === 'running' && !this.netUis()[index]?.session) {
          this.pressing[index] = { key, until: Date.now() + PRESS_MS };
        }
      }, after);
      this.script.add(timer);
    };
    press(0, HOST_KEY, HOST_AFTER_MS);
    press(1, JOIN_KEY, JOIN_AFTER_MS);
  }

  protected reset(): void {
    this.clearScript();
    this.stateRows.set([]);
    this.game.set(exampleGame(this.example()));
  }

  /** Playing one from idle plays the other (see the constructor), so each is asked as it is now. */
  protected togglePlay(): void {
    const running = this.running();
    for (const runtime of this.runtimes()) {
      const state = runtime.state();
      if (running) {
        runtime.pause();
      } else if (state === 'paused') {
        runtime.resume();
      } else if (state === 'idle') {
        runtime.play();
      } else if (state === 'halted') {
        runtime.restart();
      }
    }
  }

  protected restart(): void {
    for (const runtime of this.runtimes()) {
      runtime.restart();
    }
  }
}
