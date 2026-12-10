import type { Game } from '../game/Game';
import type { ConsoleEntry } from '../loop/ConsoleBuffer';
import { STEP_MS } from '../loop/GameLoop';
import type { NetHostOptions, NetUi } from '../net/NetUi';
import { netPermissionsOf } from '../net/rules';
import type {
  PlayerNumber,
  SessionRole,
  SessionTransport,
  SessionTransportEvents,
} from '../net/SessionTransport';
import { SharedTableSession } from '../net/SharedTableSession';
import { Engine } from './Engine';
import type { EngineError } from './EngineError';
import { FrameRecorder, type HeldAction, heldInput } from './headless';

/** One player of a run: a console of their own, with the game on it. */
export interface PlayerScript {
  /** Frames count from 1 and are the same for everyone. */
  held?: readonly HeldAction[];
  /** The frame the player starts the game on. */
  join?: number;
  /** The frame the player closes the game on, without a word to the others. */
  leave?: number;
}

export interface PlayerRun {
  /** Frames that ran whole. */
  frames: number;
  error: EngineError | null;
  console: Pick<ConsoleEntry, 'level' | 'text' | 'frame'>[];
  /** What `net.id()` gives, null for a player in no session. */
  id: PlayerNumber | null;
  role: SessionRole | null;
  /** `net.state` as the player had it at the end, or as they left; by path. */
  state: Record<string, unknown> | null;
}

export interface SessionEvent {
  frame: number;
  /** The player, counted from 1 in the order they were given. */
  player: number;
  what:
    | 'hosts'
    | 'waits for a host'
    | 'joins'
    | 'leaves'
    | 'is refused: the session is full'
    | 'is refused: someone hosts already';
}

/** What a player ended with that is not what the host ended with. */
export interface StateDifference {
  path: string;
  player: number;
  host: unknown;
  held: unknown;
}

export interface MultiplayerRun {
  frames: number;
  players: PlayerRun[];
  events: SessionEvent[];
  differences: StateDifference[];
}

type AnyListener = (...args: unknown[]) => void;

/**
 * The room the players meet in. What one sends reaches the others between two frames, in the order
 * it was sent, and as the copy a network would make of it.
 */
class Room {
  private readonly mail: (() => void)[] = [];
  private readonly seats = new Map<PlayerNumber, RoomTransport>();
  private host: RoomTransport | null = null;
  private lastId = 0;
  maxPlayers = 0;

  get open(): boolean {
    return this.host !== null;
  }

  get full(): boolean {
    return this.seats.size >= this.maxPlayers;
  }

  seat(role: SessionRole): RoomTransport {
    this.lastId += 1;
    return new RoomTransport(role, this.lastId, this);
  }

  /** Taken once the session listens, so nothing sent to it is missed. */
  enter(transport: RoomTransport): void {
    this.seats.set(transport.selfPlayer, transport);
    if (transport.role === 'host') {
      this.host = transport;
    } else {
      this.post(this.host, 'peerJoined', transport.selfPlayer);
    }
  }

  quit(transport: RoomTransport): void {
    if (!this.seats.delete(transport.selfPlayer)) {
      return;
    }
    if (this.host !== transport) {
      this.post(this.host, 'peerLeft', transport.selfPlayer);
      return;
    }
    this.host = null;
    for (const seat of this.seats.values()) {
      this.post(seat, 'ended');
    }
    this.seats.clear();
  }

  toHost<E extends keyof SessionTransportEvents>(
    event: E,
    ...args: Parameters<SessionTransportEvents[E]>
  ): void {
    this.post(this.host, event, ...args);
  }

  to(player: PlayerNumber, data: unknown): void {
    this.post(this.seats.get(player) ?? null, 'response', data);
  }

  toOthers(data: unknown): void {
    for (const seat of this.seats.values()) {
      if (seat !== this.host) {
        this.post(seat, 'state', data);
      }
    }
  }

  private post<E extends keyof SessionTransportEvents>(
    seat: RoomTransport | null,
    event: E,
    ...args: Parameters<SessionTransportEvents[E]>
  ): void {
    const copy = JSON.parse(JSON.stringify(args)) as typeof args;
    this.mail.push(() => seat?.fire(event, ...copy));
  }

  /** Delivers what was sent so far, and answers whether there was anything. */
  deliver(): boolean {
    const mail = this.mail.splice(0);
    for (const letter of mail) {
      letter();
    }
    return mail.length > 0;
  }
}

class RoomTransport implements SessionTransport {
  private readonly listeners = new Map<keyof SessionTransportEvents, Set<AnyListener>>();

  constructor(
    readonly role: SessionRole,
    readonly selfPlayer: PlayerNumber,
    private readonly room: Room,
  ) {}

  broadcastState(data: unknown): void {
    this.room.toOthers(data);
  }

  respondTo(player: PlayerNumber, data: unknown): void {
    this.room.to(player, data);
  }

  sendRequest(data: unknown): void {
    this.room.toHost('request', this.selfPlayer, data);
  }

  on<E extends keyof SessionTransportEvents>(event: E, listener: SessionTransportEvents[E]): void {
    const held = this.listeners.get(event) ?? new Set<AnyListener>();
    held.add(listener as AnyListener);
    this.listeners.set(event, held);
  }

  off<E extends keyof SessionTransportEvents>(event: E, listener: SessionTransportEvents[E]): void {
    this.listeners.get(event)?.delete(listener as AnyListener);
  }

  fire<E extends keyof SessionTransportEvents>(
    event: E,
    ...args: Parameters<SessionTransportEvents[E]>
  ): void {
    for (const listener of [...(this.listeners.get(event) ?? [])]) {
      listener(...args);
    }
  }

  destroy(): void {
    this.room.quit(this);
    this.listeners.clear();
  }
}

/** A write leaves its session a few microtasks after it was made. */
const MICROTASKS = 8;
const settle = async (): Promise<void> => {
  for (let i = 0; i < MICROTASKS; i += 1) {
    await Promise.resolve();
  }
};

/** Rounds of mail delivered once the last frame ran, so what was on its way has arrived. */
const LAST_ROUNDS = 20;
const SEATS = { min: 2, max: 16 } as const;

/** One player's console, for as long as it is on. */
class Seat {
  readonly run: PlayerRun = {
    frames: 0,
    error: null,
    console: [],
    id: null,
    role: null,
    state: null,
  };
  private engine: Engine | null = null;
  private session: SharedTableSession | null = null;

  constructor(
    readonly number: number,
    readonly script: PlayerScript,
  ) {}

  get playing(): boolean {
    return this.engine !== null && !this.engine.error;
  }

  start(game: Game, netUi: NetUi, frame: () => number): void {
    const engine = new Engine({
      game,
      gfx: new FrameRecorder(game.palette),
      inputs: [heldInput(this.script.held ?? [], frame)],
      driver: { request: () => 0, cancel: () => undefined },
      netUi,
      netPermissions: netPermissionsOf(game),
      consoleCapacity: 200,
    });
    this.engine = engine;
    if (!engine.load()) {
      engine.run();
    }
    this.read();
  }

  tick(): void {
    this.engine?.tick(STEP_MS);
    this.read();
  }

  hold(session: SharedTableSession): void {
    this.session = session;
    this.run.id = session.selfPlayer;
    this.run.role = session.isHost ? 'host' : 'slave';
    session.onClosed(() => {
      this.run.state = session.values();
      if (this.session === session) {
        this.session = null;
      }
    });
  }

  get live(): SharedTableSession | null {
    return this.session;
  }

  leave(): void {
    this.session?.destroy();
  }

  read(): void {
    const { engine, run } = this;
    if (!engine) {
      return;
    }
    run.error = engine.error;
    run.frames = engine.error ? Math.max(0, engine.stats.frame - 1) : engine.stats.frame;
    run.console = engine.console.lines.map(({ level, text, frame }) => ({ level, text, frame }));
    run.state = this.session?.values() ?? run.state;
  }

  stop(): void {
    this.read();
    this.engine?.destroy();
    this.engine = null;
  }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Runs a game on several consoles at once, in one process, which meet in one session: the first to
 * call `net.host` opens it, and `net.join` enters it, or waits for it. The games are started and
 * left by their scripts and find each other by their own code, as players would make them.
 *
 * What is sent takes a frame to arrive and is never lost: this is what the game's own code does,
 * not what a network does to it. As `runHeadless`, it runs the game's code in the calling process.
 */
export async function runMultiplayer(
  game: Game,
  { frames, players }: { frames: number; players: readonly PlayerScript[] },
): Promise<MultiplayerRun> {
  let frame = 0;
  const room = new Room();
  const events: SessionEvent[] = [];
  const seats = players.map((script, i) => new Seat(i + 1, script));
  const waiting: { seat: Seat; enter: () => void }[] = [];
  const say = (seat: Seat, what: SessionEvent['what']): void => {
    events.push({ frame, player: seat.number, what });
  };

  const open = (seat: Seat, role: SessionRole): SharedTableSession => {
    const transport = room.seat(role);
    const session = new SharedTableSession(transport, netPermissionsOf(game));
    seat.hold(session);
    session.onClosed(() => {
      say(seat, 'leaves');
    });
    room.enter(transport);
    say(seat, role === 'host' ? 'hosts' : 'joins');
    return session;
  };
  const netUiOf = (seat: Seat): NetUi => {
    const join = (onReady: (session: SharedTableSession | null) => void): void => {
      if (!room.open) {
        say(seat, 'waits for a host');
        waiting.push({
          seat,
          enter: () => {
            join(onReady);
          },
        });
        return;
      }
      if (room.full) {
        say(seat, 'is refused: the session is full');
        queueMicrotask(() => {
          onReady(null);
        });
        return;
      }
      const session = open(seat, 'slave');
      // Never within the call that asked, as a dialog answers.
      queueMicrotask(() => {
        onReady(session);
      });
    };
    return {
      join,
      host: (options: NetHostOptions, onReady) => {
        if (room.open) {
          say(seat, 'is refused: someone hosts already');
          queueMicrotask(() => {
            onReady(null);
          });
          return;
        }
        room.maxPlayers = Math.min(SEATS.max, Math.max(SEATS.min, Math.trunc(options.maxPlayers)));
        const session = open(seat, 'host');
        queueMicrotask(() => {
          onReady(session);
        });
      },
      leave: () => {
        seat.leave();
      },
    };
  };

  try {
    for (frame = 1; frame <= frames; frame += 1) {
      for (const seat of seats) {
        if (frame === (seat.script.join ?? 1)) {
          seat.start(game, netUiOf(seat), () => frame);
        }
        if (frame === seat.script.leave) {
          seat.stop();
        }
        if (seat.playing) {
          seat.tick();
        }
      }
      if (room.open) {
        for (const { seat, enter } of waiting.splice(0)) {
          if (seat.playing) {
            enter();
          }
        }
      }
      await settle();
      room.deliver();
      await settle();
      if (
        seats.every((seat) => !seat.playing && (seat.script.join ?? 1) <= frame) ||
        seats.every((seat) => seat.run.error)
      ) {
        break;
      }
    }
    const ran = Math.min(frame, frames);
    frame = ran;
    for (let round = 0; round < LAST_ROUNDS && room.deliver(); round += 1) {
      await settle();
    }

    const host = seats.find((seat) => seat.live?.isHost);
    const truth = host?.live?.values() ?? {};
    const differences: StateDifference[] = [];
    for (const seat of seats) {
      seat.read();
      const held = seat.live && !seat.live.isHost ? seat.live.values() : null;
      for (const path of held ? new Set([...Object.keys(truth), ...Object.keys(held)]) : []) {
        const readable = host?.live?.readableByClients(path) ?? true;
        if (readable && !same(truth[path], held?.[path])) {
          differences.push({ path, player: seat.number, host: truth[path], held: held?.[path] });
        }
      }
    }
    const left = events.length;
    for (const seat of seats) {
      seat.stop();
    }
    // Closing the run is no one leaving it.
    events.length = left;
    return { frames: ran, players: seats.map((seat) => seat.run), events, differences };
  } finally {
    for (const seat of seats) {
      seat.stop();
    }
  }
}
