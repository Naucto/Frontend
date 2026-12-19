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
import type { EngineError } from './EngineError';
import { type HeadlessEngine, type HeldAction, startHeadless } from './headless';

/** One player of a run: a console of their own, with the game on it. */
export interface PlayerScript {
  /** Frames count from 1 and are the same for everyone. */
  held?: readonly HeldAction[];
  /** The frame the player starts the game on. */
  join?: number;
  /** The frame the player closes the game on, without a word to the others. */
  leave?: number;
  /** Stop before frame from. Start a fresh console at to and let the game rejoin. */
  disconnects?: readonly { from: number; to: number }[];
}

export interface NetworkConditions {
  latencyFrames?: number;
  jitterFrames?: number;
  packetLoss?: number;
  seed?: number;
  outages?: readonly { from: number; to: number }[];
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
  network?: {
    sent: number;
    delivered: number;
    dropped: number;
    pending: number;
  };
}

type AnyListener = (...args: unknown[]) => void;

/**
 * The room the players meet in. What one sends reaches the others between two frames, in the order
 * it was sent, and as the copy a network would make of it.
 */
class Room {
  private readonly mail: (() => void)[] = [];
  private readonly pending: {
    due: number;
    deliver: () => void;
  }[] = [];
  private readonly seats = new Map<PlayerNumber, RoomTransport>();
  private readonly network: Required<NetworkConditions> | null;
  private randomState: number;
  private readonly delivery = new WeakMap<RoomTransport, number>();
  private readonly counts = { sent: 0, delivered: 0, dropped: 0 };
  private host: RoomTransport | null = null;
  private lastId = 0;
  private frame = 0;
  maxPlayers = 0;

  constructor(conditions?: NetworkConditions) {
    if (conditions === undefined) {
      this.network = null;
      this.randomState = 0;
    } else {
      this.network = {
        latencyFrames: Math.min(60, Math.max(1, Math.trunc(conditions.latencyFrames ?? 1))),
        jitterFrames: Math.min(30, Math.max(0, Math.trunc(conditions.jitterFrames ?? 0))),
        packetLoss: Math.min(1, Math.max(0, conditions.packetLoss ?? 0)),
        seed: Math.trunc(conditions.seed ?? 1),
        outages: conditions.outages ?? [],
      };
      this.randomState = this.network.seed >>> 0;
    }
  }

  get open(): boolean {
    return this.host !== null;
  }

  get full(): boolean {
    return this.seats.size >= this.maxPlayers;
  }

  setFrame(frame: number): void {
    this.frame = frame;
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
    const deliver = (): void => {
      seat?.fire(event, ...copy);
    };
    if (this.network && (event === 'request' || event === 'response' || event === 'state')) {
      this.counts.sent += 1;
      const delay =
        this.network.latencyFrames +
        Math.floor(this.nextRandom() * (this.network.jitterFrames + 1));
      // A packet delivered at the end of frame n is visible on frame n + 1.
      // Keep writes to the same destination ordered even when jitter varies.
      const due = Math.max(this.frame + delay - 1, seat ? (this.delivery.get(seat) ?? 0) : 0);
      const outage = this.network.outages.some(
        ({ from, to }) =>
          (this.frame >= from && this.frame <= to) || (due + 1 >= from && due + 1 <= to),
      );
      if (this.nextRandom() < this.network.packetLoss || outage || this.pending.length >= 4096) {
        this.counts.dropped += 1;
        return;
      }
      if (seat) {
        this.delivery.set(seat, due);
      }
      this.pending.push({ due, deliver });
      return;
    }
    this.mail.push(deliver);
  }

  /** Delivers what was sent so far, and answers whether there was anything. */
  deliver(frame = 0): boolean {
    const mail = this.mail.splice(0);
    for (const letter of mail) {
      letter();
    }
    const sent = this.pending.splice(0);
    for (const packet of sent) {
      if (packet.due > frame) {
        this.pending.push(packet);
      } else {
        packet.deliver();
        this.counts.delivered++;
      }
    }
    return mail.length > 0 || sent.length > 0;
  }

  /** Between runs of the Lua loop we can fast-forward to the next packet. */
  flush(): boolean {
    if (!this.mail.length && this.pending.length) {
      this.frame = Math.min(...this.pending.map((packet) => packet.due));
    }
    return this.deliver(this.frame);
  }

  get stats(): MultiplayerRun['network'] {
    return { ...this.counts, pending: this.pending.length };
  }

  private nextRandom(): number {
    this.randomState = (1664525 * this.randomState + 1013904223) >>> 0;
    return this.randomState / 0x100000000;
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
  private headless: HeadlessEngine | null = null;
  private session: SharedTableSession | null = null;

  constructor(
    readonly number: number,
    readonly script: PlayerScript,
  ) {}

  get playing(): boolean {
    return this.headless !== null && !this.headless.engine.error;
  }

  start(game: Game, netUi: NetUi, frame: () => number): void {
    this.run.id = null;
    this.run.role = null;
    this.run.state = null;
    this.headless = startHeadless(game, this.script.held ?? [], frame, netUi);
    this.read();
  }

  tick(): void {
    this.headless?.engine.tick(STEP_MS);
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
    const { headless, run } = this;
    if (!headless) {
      return;
    }
    Object.assign(run, headless.read());
    run.state = this.session?.values() ?? run.state;
  }

  stop(): void {
    this.read();
    this.headless?.engine.destroy();
    this.headless = null;
  }
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Runs a game on several consoles at once, in one process, which meet in one session: the first to
 * call `net.host` opens it, and `net.join` enters it, or waits for it. The games are started and
 * left by their scripts and find each other by their own code, as players would make them.
 *
 * Data arrives on the next frame unless the caller specifies simulated conditions. Membership
 * events remain reliable. As `runHeadless`, this runs the game's code in the calling process.
 */
export async function runMultiplayer(
  game: Game,
  {
    frames,
    players,
    network,
  }: { frames: number; players: readonly PlayerScript[]; network?: NetworkConditions },
): Promise<MultiplayerRun> {
  let frame = 0;
  const room = new Room(network);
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
      room.setFrame(frame);
      for (const seat of seats) {
        const { disconnects, join = 1, leave } = seat.script;
        if (frame === leave || disconnects?.some(({ from }) => frame === from)) {
          seat.stop();
          // A pending join belongs to the old console, even when the new one is online.
          for (let i = waiting.length - 1; i >= 0; i--) {
            if (waiting[i]?.seat === seat) {
              waiting.splice(i, 1);
            }
          }
        } else if (frame === join || disconnects?.some(({ to }) => frame === to)) {
          seat.start(game, netUiOf(seat), () => frame);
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
      room.deliver(frame);
      await settle();
      if (
        seats.every(
          ({ playing, script }) =>
            !playing &&
            (script.join ?? 1) <= frame &&
            !script.disconnects?.some(({ to }) => to > frame),
        )
      ) {
        break;
      }
    }
    const ran = Math.min(frame, frames);
    frame = ran;
    for (let round = 0; round < LAST_ROUNDS && room.flush(); round += 1) {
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
    return {
      frames: ran,
      players: seats.map((seat) => seat.run),
      events,
      differences,
      ...(network ? { network: room.stats } : {}),
    };
  } finally {
    for (const seat of seats) {
      seat.stop();
    }
  }
}
