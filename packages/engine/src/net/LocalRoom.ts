import type { Clock } from '../api/ports';
import type { Destroyable } from '../types';
import type { NetPermissions } from './NetPermissions';
import type {
  PlayerNumber,
  SessionRole,
  SessionTransport,
  SessionTransportEvents,
} from './SessionTransport';
import { SharedTableSession } from './SharedTableSession';

/**
 * What a room is timed on. Latency, jitter and outages count in whatever it reads: milliseconds on
 * a page, frames in a headless run.
 */
export interface RoomClock extends Clock {
  /**
   * Calls `wake`, never within this call, once `now()` reads `at` or later, and answers what
   * cancels it. A clock without it is driven by its owner, who calls `deliver` itself.
   */
  wakeAt?(at: number, wake: () => void): () => void;
}

const wallClock: RoomClock = {
  now: () => performance.now(),
  wakeAt: (at, wake) => {
    const timer = setTimeout(wake, Math.max(0, Math.ceil(at - performance.now())));
    return () => {
      clearTimeout(timer);
    };
  },
};

/** What the line between the players does to the data that crosses it. */
export interface LineConditions {
  /** One way, on the room's clock. */
  latency?: number;
  /** Added to the latency of each message: a whole number from 0 to this, drawn at random. */
  jitter?: number;
  /**
   * The share of messages lost on the way, from 0 to 1. The line is a reliable ordered channel, as
   * a real session's data channels are: a lost message is sent again once a round trip has told
   * the sender, and holds back those sent after it to the same player.
   */
  loss?: number;
  /** Where the random draws start, so a run can be played again. */
  seed?: number;
  /**
   * Spans of the room's clock, both ends included, in which nothing crosses: a message sent or
   * arriving in one is lost, and sent again a round trip later.
   */
  outages?: readonly { from: number; to: number }[];
}

/**
 * When a message sent at `now` gets across `line`, and how many times it was lost on the way. The
 * line is a reliable channel: a loss is noticed a round trip later and the message sent again. The
 * jitter is drawn first, then whether the first try is lost.
 */
export function crossLine(
  line: Pick<Required<LineConditions>, 'latency' | 'jitter' | 'loss' | 'outages'>,
  now: number,
  random: () => number,
): { arrives: number; lost: number } {
  const jitter = Math.floor(random() * (line.jitter + 1));
  const roundTrip = Math.max(1, 2 * line.latency);
  const out = (time: number): boolean =>
    line.outages.some(({ from, to }) => time >= from && time <= to);
  let lostOnce = random() < line.loss;
  let sentAt = now;
  let lost = 0;
  while (lostOnce || out(sentAt) || out(sentAt + line.latency + jitter)) {
    lostOnce = false;
    lost += 1;
    sentAt += roundTrip;
  }
  return { arrives: sentAt + line.latency + jitter, lost };
}

/** A message of a session crossing the line. Who enters and leaves the room is not one. */
export interface RoomMessage {
  from: PlayerNumber;
  to: PlayerNumber;
  kind: 'state' | 'request' | 'response';
  /** The copy the receiver gets. */
  data: unknown;
  sentAt: number;
  /** When it arrives, on the room's clock. */
  due: number;
  /** How many times it was lost before it got through. */
  lost: number;
}

export interface LineCounts {
  sent: number;
  delivered: number;
  /** Each time a message was lost on the way; every one was sent again. */
  dropped: number;
  /** Messages on their way. */
  pending: number;
}

type AnyListener = (...args: unknown[]) => void;

/** What a seat's transport sends through: the room's own line. */
interface Line {
  toHost(from: PlayerNumber, data: unknown): void;
  to(from: PlayerNumber, player: PlayerNumber, data: unknown): void;
  toOthers(from: PlayerNumber, data: unknown): void;
  quit(transport: RoomTransport): void;
}

class RoomTransport implements SessionTransport {
  private readonly listeners = new Map<keyof SessionTransportEvents, Set<AnyListener>>();

  constructor(
    readonly role: SessionRole,
    readonly selfPlayer: PlayerNumber,
    private readonly line: Line,
  ) {}

  broadcastState(data: unknown): void {
    this.line.toOthers(this.selfPlayer, data);
  }

  respondTo(player: PlayerNumber, data: unknown): void {
    this.line.to(this.selfPlayer, player, data);
  }

  sendRequest(data: unknown): void {
    this.line.toHost(this.selfPlayer, data);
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
    this.line.quit(this);
    this.listeners.clear();
  }
}

/**
 * A room the sessions of one process meet in, with no backend: the first to enter hosts, the others
 * join. What one sends reaches the others as the copy a network would make of it, in the order it
 * was sent. With no line conditions it arrives at the next delivery; with them, after their
 * latency, and later still when lost. Who enters and leaves always arrives at the next delivery.
 *
 * Deliveries follow the clock when it can wake the room (the page's, by default), and are made by
 * whoever drives it otherwise (a headless run, once per frame).
 */
export class LocalRoom implements Destroyable {
  private seatCount = 0;
  private readonly clock: RoomClock;
  private conditions: Required<LineConditions> | null = null;
  private randomState = 0;
  private readonly mail: (() => void)[] = [];
  private readonly pending: { due: number; deliver: () => void }[] = [];
  /** When the last message to each seat arrives, so none overtakes it. */
  private readonly lastDue = new WeakMap<RoomTransport, number>();
  private readonly seats = new Map<PlayerNumber, RoomTransport>();
  private readonly counts = { sent: 0, delivered: 0, dropped: 0 };
  private readonly messageListeners = new Set<(message: RoomMessage) => void>();
  private readonly hostWaiters = new Set<() => void>();
  private host: RoomTransport | null = null;
  private lastId = 0;
  private destroyed = false;
  private wake: { at: number; cancel: () => void } | null = null;
  private readonly line: Line = {
    toHost: (from, data) => {
      this.post(this.host, 'request', [from, data], from);
    },
    to: (from, player, data) => {
      this.post(this.seats.get(player) ?? null, 'response', [data], from);
    },
    toOthers: (from, data) => {
      for (const seat of this.seats.values()) {
        if (seat !== this.host) {
          this.post(seat, 'state', [data], from);
        }
      }
    },
    quit: (transport) => {
      if (!this.seats.delete(transport.selfPlayer)) {
        return;
      }
      if (this.host !== transport) {
        this.post(this.host, 'peerLeft', [transport.selfPlayer]);
        return;
      }
      this.host = null;
      for (const seat of this.seats.values()) {
        this.post(seat, 'ended', []);
      }
      this.seats.clear();
    },
  };

  constructor({ clock = wallClock, line }: { clock?: RoomClock; line?: LineConditions } = {}) {
    this.clock = clock;
    this.setLine(line);
  }

  /**
   * Changes the line from the next message on, its random draws starting again from its seed. What
   * is already on its way arrives first.
   */
  setLine(line: LineConditions | undefined): void {
    if (line === undefined) {
      this.conditions = null;
      return;
    }
    this.conditions = {
      latency: Math.max(0, line.latency ?? 0),
      jitter: Math.max(0, Math.trunc(line.jitter ?? 0)),
      loss: Math.min(1, Math.max(0, line.loss ?? 0)),
      seed: Math.trunc(line.seed ?? 1),
      outages: line.outages ?? [],
    };
    this.randomState = this.conditions.seed >>> 0;
  }

  private nextRandom(): number {
    this.randomState = (1664525 * this.randomState + 1013904223) >>> 0;
    return this.randomState / 0x100000000;
  }

  private report(
    seat: RoomTransport | null,
    event: keyof SessionTransportEvents,
    copy: unknown[],
    from: PlayerNumber,
    sentAt: number,
    due: number,
    lost: number,
  ): void {
    if (!seat || this.messageListeners.size === 0) {
      return;
    }
    const message: RoomMessage = {
      from,
      to: seat.selfPlayer,
      kind: event as RoomMessage['kind'],
      data: event === 'request' ? copy[1] : copy[0],
      sentAt,
      due,
      lost,
    };
    for (const listener of this.messageListeners) {
      listener(message);
    }
  }

  /** When the next delivery is due on the room's clock, or null when nothing is on its way. */
  get nextDue(): number | null {
    if (this.mail.length > 0) {
      return this.clock.now();
    }
    return this.pending.reduce<number | null>(
      (earliest, { due }) => (earliest === null ? due : Math.min(earliest, due)),
      null,
    );
  }

  private schedule(): void {
    const at = this.nextDue;
    if (!this.clock.wakeAt || at === null || (this.wake && this.wake.at <= at)) {
      return;
    }
    this.wake?.cancel();
    this.wake = {
      at,
      cancel: this.clock.wakeAt(at, () => {
        this.wake = null;
        this.deliver();
      }),
    };
  }

  private post<E extends keyof SessionTransportEvents>(
    seat: RoomTransport | null,
    event: E,
    args: Parameters<SessionTransportEvents[E]>,
    from?: PlayerNumber,
  ): void {
    // What a session sends as it closes after the room is gone reaches nobody, and wakes nothing.
    if (this.destroyed) {
      return;
    }
    const copy = JSON.parse(JSON.stringify(args)) as typeof args;
    const deliver = (): void => {
      seat?.fire(event, ...copy);
    };
    const line = this.conditions;
    const now = this.clock.now();
    // Only a session's data has a sender: who enters and leaves never waits on the line.
    if (from === undefined || line === null) {
      // A line taken away may still carry messages to this seat: what follows waits for them.
      const behind = from !== undefined && seat ? (this.lastDue.get(seat) ?? 0) : 0;
      if (behind > now) {
        this.pending.push({ due: behind, deliver });
      } else {
        this.mail.push(deliver);
      }
      if (from !== undefined) {
        this.report(seat, event, copy, from, now, Math.max(now, behind), 0);
      }
      this.schedule();
      return;
    }
    this.counts.sent += 1;
    const { arrives, lost } = crossLine(line, now, () => this.nextRandom());
    this.counts.dropped += lost;
    const due = Math.max(arrives, seat ? (this.lastDue.get(seat) ?? 0) : 0);
    if (seat) {
      this.lastDue.set(seat, due);
    }
    this.pending.push({ due, deliver });
    this.report(seat, event, copy, from, now, due, lost);
    this.schedule();
  }

  /**
   * Seats the host opened the session with, from 2 to 16 as in a real session; a join past them is
   * refused.
   */
  get maxPlayers(): number {
    return this.seatCount;
  }

  set maxPlayers(count: number) {
    this.seatCount = Math.min(16, Math.max(2, Math.trunc(count)));
  }

  get hosted(): boolean {
    return this.host !== null;
  }

  get full(): boolean {
    return this.seats.size >= this.maxPlayers;
  }

  /**
   * Opens a session in the room. Whoever asks checks first that a host is wanted (`hosted`) and
   * that a joiner has a seat (`full`).
   */
  enter(role: SessionRole, permissions: NetPermissions): SharedTableSession {
    // An emptied room is a new session to whoever enters it next, numbered from 1 again.
    if (this.seats.size === 0) {
      this.lastId = 0;
    }
    this.lastId += 1;
    const transport = new RoomTransport(role, this.lastId, this.line);
    // Listening before it is seated, so nothing sent to it is missed.
    const session = new SharedTableSession(transport, permissions);
    this.seats.set(transport.selfPlayer, transport);
    if (role === 'host') {
      this.host = transport;
      for (const waiter of this.hostWaiters) {
        queueMicrotask(waiter);
      }
      this.hostWaiters.clear();
    } else {
      this.post(this.host, 'peerJoined', [transport.selfPlayer]);
    }
    return session;
  }

  /** Calls `enter` once a host has opened the room; answers what stops waiting. */
  whenHosted(enter: () => void): () => void {
    this.hostWaiters.add(enter);
    return () => {
      this.hostWaiters.delete(enter);
    };
  }

  /** Every message as it is sent; answers what stops listening. */
  onMessage(listener: (message: RoomMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => {
      this.messageListeners.delete(listener);
    };
  }

  /**
   * Delivers what arrived by `until`, and answers whether anything was on its way. Who enters and
   * leaves goes first.
   */
  deliver(until = this.clock.now()): boolean {
    const mail = this.mail.splice(0);
    for (const letter of mail) {
      letter();
    }
    const sent = this.pending.splice(0);
    // What is not due yet goes back first, so what a delivery sends on lines up behind it.
    this.pending.push(...sent.filter((packet) => packet.due > until));
    for (const packet of sent.filter((each) => each.due <= until)) {
      packet.deliver();
      this.counts.delivered += 1;
    }
    this.schedule();
    return mail.length > 0 || sent.length > 0;
  }

  get stats(): LineCounts {
    return { ...this.counts, pending: this.pending.length };
  }

  destroy(): void {
    this.destroyed = true;
    this.wake?.cancel();
    this.wake = null;
    this.mail.length = 0;
    this.pending.length = 0;
    this.messageListeners.clear();
    this.hostWaiters.clear();
  }
}
