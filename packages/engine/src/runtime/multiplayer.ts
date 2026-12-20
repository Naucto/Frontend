import type { Game } from '../game/Game';
import type { ConsoleEntry } from '../loop/ConsoleBuffer';
import { STEP_MS } from '../loop/GameLoop';
import { type LineCounts, LocalRoom } from '../net/LocalRoom';
import type { NetHostOptions, NetUi } from '../net/NetUi';
import { netPermissionsOf } from '../net/rules';
import type { PlayerNumber, SessionRole } from '../net/SessionTransport';
import type { SharedTableSession } from '../net/SharedTableSession';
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
  /** As a real session's channel, a lost message is not gone: it is sent again, and arrives late. */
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
  network?: LineCounts;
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
 * Data arrives on the next frame unless the caller specifies simulated conditions, under which a
 * loss or an outage delays it and never loses it. Membership events arrive on the next frame. As
 * `runHeadless`, this runs the game's code in the calling process.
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
  /** The room's clock, in frames: the frame being played, then the next arrival once none is. */
  let time = 0;
  const room = new LocalRoom({
    clock: { now: () => time },
    ...(network
      ? {
          line: {
            latency: Math.min(60, Math.max(1, Math.trunc(network.latencyFrames ?? 1))),
            jitter: Math.min(30, Math.max(0, Math.trunc(network.jitterFrames ?? 0))),
            loss: network.packetLoss ?? 0,
            seed: network.seed ?? 1,
            outages: network.outages ?? [],
          },
        }
      : {}),
  });
  const events: SessionEvent[] = [];
  const seats = players.map((script, i) => new Seat(i + 1, script));
  const waiting: { seat: Seat; enter: () => void }[] = [];
  const say = (seat: Seat, what: SessionEvent['what']): void => {
    events.push({ frame, player: seat.number, what });
  };

  const open = (seat: Seat, role: SessionRole): SharedTableSession => {
    const session = room.enter(role, netPermissionsOf(game));
    seat.hold(session);
    session.onClosed(() => {
      say(seat, 'leaves');
    });
    say(seat, role === 'host' ? 'hosts' : 'joins');
    return session;
  };
  const netUiOf = (seat: Seat): NetUi => {
    const join = (onReady: (session: SharedTableSession | null) => void): void => {
      if (!room.hosted) {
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
        if (room.hosted) {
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
      time = frame;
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
      if (room.hosted) {
        for (const { seat, enter } of waiting.splice(0)) {
          if (seat.playing) {
            enter();
          }
        }
      }
      await settle();
      // What arrives by the start of the next frame is read on it.
      room.deliver(frame + 1);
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
    for (let round = 0; round < LAST_ROUNDS; round += 1) {
      const next = room.nextDue;
      if (next === null) {
        break;
      }
      // No game steps any more, so the clock skips to the next arrival.
      time = Math.max(time, next - 1);
      room.deliver(time + 1);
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
