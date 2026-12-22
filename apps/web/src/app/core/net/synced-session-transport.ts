import type { GameTableServerMessage } from '@naucto/api-client';
import {
  crossLine,
  type PlayerNumber,
  type RelayUsage,
  type SessionRole,
  type SessionTransport,
  type SessionTransportEvents,
} from '@naucto/engine';
// The min build's default export is the constructor only; pull the type members
// from the @types/simple-peer namespace.
import type {
  Instance as PeerInstance,
  SignalData as PeerSignalData,
  SimplePeerData as PeerData,
} from 'simple-peer';
import SimplePeer from 'simple-peer/simplepeer.min.js';

import type { RefreshedTicket } from './session-signaling-socket';
import { SessionSignalingSocket } from './session-signaling-socket';

export interface SyncedSessionTransportOptions {
  role: SessionRole;
  selfPlayer: PlayerNumber;
  signalingUrl: string;
  ticket: string;
  ticketIssuedAt: number;
  iceServers: RTCIceServer[];
  /**
   * Gather relay candidates only, to measure what a relayed session costs; spends real relay
   * allowance.
   */
  relayOnly?: boolean;

  refreshTicket: (current: string) => Promise<RefreshedTicket | null>;
}

type AnyListener = (...args: unknown[]) => void;

interface Peer {
  conn: PeerInstance;
  channelOpen: boolean;
  announced: boolean;
  /** Last measured round-trip time in ms, null until the first pong lands. */
  rttMs: number | null;
  usage: RelayUsage | null;
  /** Whether the other end's last relayed frame has arrived: what it sends now comes by the channel. */
  direct: boolean;
  /** Frames the channel brought while the other end's last relayed ones were still on their way. */
  held: (() => void)[] | null;
}

/**
 * The last frame an end relays before it moves to the channel, carried as the data of a request or a
 * response: the relay takes no other type, and a session ignores a kind it does not know.
 */
const RELAY_END = 'relay-end';

/** How long the channel waits for that frame, which a relay cut meanwhile never brings. */
const RELAY_END_TIMEOUT_MS = 2000;

const isRelayEnd = (data: unknown): boolean =>
  typeof data === 'object' && data !== null && (data as { kind?: unknown }).kind === RELAY_END;

/** How often each open channel is pinged. */
const PING_INTERVAL_MS = 2000;

/**
 * `getStats` is real on the peer and absent from its typings, so the shape it answers with is
 * declared here rather than assumed.
 */
interface StatsCapable {
  getStats(cb: (err: Error | null, reports: Record<string, unknown>[]) => void): void;
}

function str(report: Record<string, unknown>, key: string): string {
  const value = report[key];
  return typeof value === 'string' ? value : '';
}

function num(report: Record<string, unknown>, key: string): number {
  const value = report[key];
  return typeof value === 'number' ? value : 0;
}

/**
 * The chosen pair's cost, or null while ICE has not settled on one.
 *
 * Each report type is matched under two spellings: browsers named these without the hyphen before
 * the standard settled, and the library passes back whatever it was handed.
 */
export function readRelayUsage(reports: Record<string, unknown>[]): RelayUsage | null {
  const locals = new Map<string, Record<string, unknown>>();
  const pairs = new Map<string, Record<string, unknown>>();
  let named = '';
  let selected: Record<string, unknown> | null = null;
  let nominated: Record<string, unknown> | null = null;

  for (const report of reports) {
    const type = str(report, 'type');
    switch (type) {
      case 'local-candidate':
      case 'localcandidate':
        locals.set(str(report, 'id'), report);
        break;
      case 'transport':
        named = str(report, 'selectedCandidatePairId') || named;
        break;
      case 'candidate-pair':
      case 'candidatepair':
        pairs.set(str(report, 'id'), report);
        if (report.selected === true) {
          selected = report;
        } else if (report.nominated === true) {
          nominated = report;
        }
        break;
    }
  }
  // Chromium never sets `selected` and may leave several pairs nominated; its transport report
  // names the one in use.
  const chosen = (named ? pairs.get(named) : undefined) ?? selected ?? nominated;
  if (!chosen) {
    return null;
  }

  const local = locals.get(str(chosen, 'localCandidateId'));
  return {
    relayed: local !== undefined && str(local, 'candidateType') === 'relay',
    bytesSent: num(chosen, 'bytesSent'),
    bytesReceived: num(chosen, 'bytesReceived'),
  };
}

// Star-to-host P2P with relay fallback. The same `{type,data}` frames ride a
// direct data channel when one is up and the WS relay otherwise; a slave whose
// host has moved to the channel ignores relayed state, which is broadcast, so
// mixed-mode sessions never double-apply.
//
// The two ends open their channel at different times and the two routes are not
// ordered against each other. Each end closes its relayed frames with a marker as
// it moves, and the other holds what the channel brings until that marker is in:
// a session gets every frame once, in the order sent.
export class SyncedSessionTransport implements SessionTransport {
  public readonly role: SessionRole;
  public readonly selfPlayer: PlayerNumber;

  private readonly signaling: SessionSignalingSocket;
  private readonly iceServers: RTCIceServer[];
  private readonly relayOnly: boolean;
  private readonly listeners = new Map<keyof SessionTransportEvents, Set<AnyListener>>();

  // host: one peer per slave player. slave: a single entry for the host, keyed by selfPlayer.
  private readonly peers = new Map<PlayerNumber, Peer>();
  private readonly departedUsage: RelayUsage[] = [];
  private destroyed = false;
  private pingTimer: ReturnType<typeof setInterval> | null = null;

  constructor(opts: SyncedSessionTransportOptions) {
    this.role = opts.role;
    this.selfPlayer = opts.selfPlayer;
    this.iceServers = opts.iceServers;
    this.relayOnly = opts.relayOnly ?? false;

    this.signaling = new SessionSignalingSocket({
      url: opts.signalingUrl,
      ticket: opts.ticket,
      ticketIssuedAt: opts.ticketIssuedAt,
      refreshTicket: opts.refreshTicket,
      onFrame: (frame) => {
        this.onFrame(frame);
      },
      onOpen: () => {
        this.onSocketOpen();
      },
      onClosed: () => {
        this.emit('closed');
      },
    });
  }

  destroy(): void {
    this.destroyed = true;
    if (this.pingTimer !== null) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.outgoingTimer !== null) {
      clearTimeout(this.outgoingTimer);
      this.outgoingTimer = null;
    }
    this.outgoing.length = 0;

    for (const peer of this.peers.values()) {
      this.teardownPeer(peer);
    }

    this.peers.clear();
    this.signaling.destroy();
  }

  /** Test-rig impairment: added latency (ms) and loss (0..1) on outgoing game frames. */
  private impairment = { latencyMs: 0, loss: 0 };
  /**
   * Game frames held back by the impairment, in the order they were sent. One queue for every
   * peer: only the test rig is impaired, and it is a slave, which sends to the host alone.
   */
  private readonly outgoing: { due: number; send: () => void }[] = [];
  private outgoingTimer: ReturnType<typeof setTimeout> | null = null;

  setImpairment(impairment: { latencyMs: number; loss: number }): void {
    this.impairment = {
      latencyMs: Math.max(0, impairment.latencyMs),
      loss: Math.min(1, Math.max(0, impairment.loss)),
    };
  }

  private readonly drainOutgoing = (): void => {
    this.outgoingTimer = null;
    const now = performance.now();
    while ((this.outgoing[0]?.due ?? Infinity) <= now) {
      this.outgoing.shift()?.send();
    }
    const next = this.outgoing[0];
    if (next) {
      this.outgoingTimer = setTimeout(this.drainOutgoing, next.due - now);
    }
  };

  /**
   * A real session's data channel is reliable and ordered, so a lost frame is late, never gone:
   * it is sent again a round trip later, and what was sent after it waits behind it. The bench's
   * latency is added to a real link, so each loss also costs the round trip measured on it.
   */
  private impaired(send: () => void): void {
    const now = performance.now();
    const { arrives, lost } = crossLine(
      { latency: this.impairment.latencyMs, jitter: 0, loss: this.impairment.loss, outages: [] },
      now,
      Math.random,
    );
    const late = arrives + lost * (this.hostPeer()?.rttMs ?? 0);
    const due = Math.max(late, this.outgoing.at(-1)?.due ?? 0);
    if (due <= now && this.outgoing.length === 0) {
      send();
      return;
    }
    this.outgoing.push({ due, send });
    if (this.outgoingTimer === null) {
      this.drainOutgoing();
    }
  }

  broadcastState(data: unknown): void {
    this.impaired(() => {
      let anyRelay = false;
      // Serialised once for every channel: this runs every frame on the host.
      let wire: string | null = null;

      for (const peer of this.peers.values()) {
        if (peer.channelOpen) {
          wire ??= JSON.stringify({ type: 'state', data });
          this.safeSend(peer, wire);
        } else {
          anyRelay = true;
        }
      }

      // Relay state is broadcast to every slave; channel-connected ones drop it.
      if (anyRelay || this.peers.size === 0) {
        this.signaling.send({ type: 'state', data });
      }
    });
  }

  respondTo(player: PlayerNumber, data: unknown): void {
    this.impaired(() => {
      const peer = this.peers.get(player);

      if (peer?.channelOpen) {
        this.safeSend(peer, JSON.stringify({ type: 'response', data }));
        return;
      }

      this.signaling.send({ type: 'response', to: player, data });
    });
  }

  sendRequest(data: unknown): void {
    this.impaired(() => {
      const host = this.hostPeer();

      if (host?.channelOpen) {
        this.safeSend(host, JSON.stringify({ type: 'request', data }));
        return;
      }

      this.signaling.send({ type: 'request', data });
    });
  }

  on<E extends keyof SessionTransportEvents>(event: E, listener: SessionTransportEvents[E]): void {
    const set = this.listeners.get(event) ?? new Set<AnyListener>();
    set.add(listener as AnyListener);
    this.listeners.set(event, set);
  }

  off<E extends keyof SessionTransportEvents>(event: E, listener: SessionTransportEvents[E]): void {
    this.listeners.get(event)?.delete(listener as AnyListener);
  }

  private emit<E extends keyof SessionTransportEvents>(
    event: E,
    ...args: Parameters<SessionTransportEvents[E]>
  ): void {
    if (this.destroyed) {
      return;
    }

    this.listeners.get(event)?.forEach((listener) => {
      listener(...args);
    });
  }

  private onSocketOpen(): void {
    this.emit('connected');

    // The slave drives the handshake (it knows it just joined); the host waits
    // for each slave's offer before answering.
    if (this.role === 'slave' && !this.peers.has(this.selfPlayer)) {
      this.createPeer(this.selfPlayer, true);
    }
  }

  private onFrame(frame: GameTableServerMessage): void {
    switch (frame.type) {
      case 'state':
        if (!this.hostPeer()?.direct) {
          this.emit('state', frame.data);
        }
        break;

      case 'response':
        if (isRelayEnd(frame.data)) {
          this.onRelayEnd(this.hostPeer());
        } else {
          this.emit('response', frame.data);
        }
        break;

      case 'request':
        if (isRelayEnd(frame.data)) {
          this.onRelayEnd(this.peers.get(frame.from));
        } else {
          this.emit('request', frame.from, frame.data);
        }
        break;

      case 'signal':
        if (frame.from !== undefined) {
          this.onSignal(frame.from, frame.data);
        } else {
          this.onSignal(this.selfPlayer, frame.data);
        }
        break;

      case 'peer-joined':
        this.onPeerJoined(frame.userId);
        break;

      case 'peer-left':
        this.onPeerLeft(frame.userId);
        break;

      case 'session-ended':
        this.emit('ended');
        break;
    }
  }

  private onPeerJoined(player: PlayerNumber): void {
    const known = this.peers.get(player)?.announced === true;
    this.ensurePeer(player);

    if (known) {
      if (this.role === 'host') {
        this.emit('peerRejoined', player);
      }
      return;
    }

    // Announced now, over the relay, so the snapshot reaches the newcomer before any live patch.
    this.announce(player);
  }

  private onPeerLeft(player: PlayerNumber): void {
    const peer = this.peers.get(player);

    if (!peer) {
      return;
    }

    if (peer.usage) {
      this.departedUsage.push(peer.usage);
    }
    this.teardownPeer(peer);
    this.peers.delete(player);
    this.emit('peerLeft', player);
  }

  private onSignal(player: PlayerNumber, data: unknown): void {
    const peer = this.ensurePeer(player);

    // A signal proves the peer is present even when its peer-joined frame was lost to a reconnect.
    this.announce(player);

    try {
      peer.conn.signal(data as PeerSignalData);
    } catch {
      /* A peer that cannot take this signal has still been announced, and stays announced. */
    }
  }

  private ensurePeer(player: PlayerNumber): Peer {
    const existing = this.peers.get(player);

    if (existing) {
      return existing;
    }

    return this.createPeer(player, false);
  }

  private createPeer(player: PlayerNumber, initiator: boolean): Peer {
    const conn = new SimplePeer({
      initiator,
      trickle: true,
      config: {
        iceServers: this.iceServers,
        ...(this.relayOnly ? { iceTransportPolicy: 'relay' as const } : {}),
      },
    });

    const peer: Peer = {
      conn,
      channelOpen: false,
      announced: false,
      rttMs: null,
      usage: null,
      direct: false,
      held: null,
    };
    this.peers.set(player, peer);

    conn.on('signal', (data) => {
      // A slave only ever signals the host, so it omits `to`; the host targets
      // the specific slave.
      if (this.role === 'host') {
        this.signaling.send({ type: 'signal', to: player, data });
      } else {
        this.signaling.send({ type: 'signal', data });
      }
    });

    conn.on('connect', () => {
      const data = { kind: RELAY_END };
      if (this.role === 'host') {
        this.signaling.send({ type: 'response', to: player, data });
      } else {
        this.signaling.send({ type: 'request', data });
      }
      peer.channelOpen = true;
      this.safeSend(peer, JSON.stringify({ type: 'handover' }));
      this.announce(player);
      this.startPinging();
    });

    conn.on('data', (raw: PeerData) => {
      this.onChannelData(player, raw);
    });

    conn.on('error', () => {
      this.announce(player);
    });
    conn.on('close', () => {
      peer.channelOpen = false;
      peer.direct = false;
      peer.rttMs = null;
      // Last, so that what the held frames are answered with goes by the relay.
      this.release(peer);
    });

    return peer;
  }

  private release(peer: Peer): void {
    const held = peer.held;
    peer.held = null;
    held?.forEach((deliver) => {
      deliver();
    });
  }

  private onRelayEnd(peer: Peer | undefined): void {
    // One that arrives after the channel has closed would shut the relay the peer is back on.
    if (!peer || peer.conn.destroyed) {
      return;
    }
    peer.direct = true;
    this.release(peer);
  }

  private onChannelData(player: PlayerNumber, raw: PeerData): void {
    let frame: { type: string; data?: unknown };

    try {
      frame = JSON.parse(
        typeof raw === 'string' ? raw : new TextDecoder().decode(raw as Uint8Array),
      ) as { type: string; data?: unknown };
    } catch {
      return;
    }

    const type = frame.type;
    switch (type) {
      case 'handover': {
        const peer = this.peers.get(player);
        if (peer && !peer.direct) {
          peer.held = [];
          setTimeout(() => {
            if (peer.held) {
              this.onRelayEnd(peer);
            }
          }, RELAY_END_TIMEOUT_MS);
        }
        break;
      }
      case 'request':
      case 'state':
      case 'response': {
        const deliver = (): void => {
          if (type === 'request') {
            this.emit(type, player, frame.data);
          } else {
            this.emit(type, frame.data);
          }
        };
        const peer = this.peers.get(player);
        if (peer?.held) {
          peer.held.push(deliver);
          break;
        }
        // A build that announces no handover has moved once it sends anything by the channel.
        if (peer) {
          peer.direct = true;
        }
        deliver();
        break;
      }
      case 'ping': {
        const peer = this.peers.get(player);
        if (peer) {
          this.safeSend(peer, JSON.stringify({ type: 'pong', data: frame.data }));
        }
        break;
      }
      case 'pong': {
        const peer = this.peers.get(player);
        const sentAt = typeof frame.data === 'number' ? frame.data : null;
        if (peer && sentAt !== null) {
          peer.rttMs = Math.max(0, Date.now() - sentAt);
        }
        break;
      }
    }
  }

  /** Round-trip time to a peer, measured over the data channel. */
  pingTo(player: PlayerNumber): number | null {
    return this.peers.get(player)?.rttMs ?? null;
  }

  relayUsage(): RelayUsage[] {
    const out: RelayUsage[] = [...this.departedUsage];
    for (const peer of this.peers.values()) {
      if (peer.usage) {
        out.push(peer.usage);
      }
    }
    return out;
  }

  /**
   * Sampled on each heartbeat: stats answer asynchronously, after a synchronous `destroy` has closed
   * the connection.
   */
  private sampleUsage(peer: Peer): void {
    (peer.conn as unknown as StatsCapable).getStats((err, reports) => {
      if (err) {
        return;
      }
      const usage = readRelayUsage(reports);
      if (usage) {
        peer.usage = usage;
      }
    });
  }

  private startPinging(): void {
    if (this.pingTimer !== null) {
      return;
    }
    this.pingTimer = setInterval(() => {
      const now = Date.now();
      for (const peer of this.peers.values()) {
        if (!peer.channelOpen) {
          continue;
        }
        this.safeSend(peer, JSON.stringify({ type: 'ping', data: now }));
        this.sampleUsage(peer);
      }
    }, PING_INTERVAL_MS);
    // Never hold a Node process open for a heartbeat (tests, headless runs).
    (this.pingTimer as { unref?: () => void }).unref?.();
  }

  private announce(player: PlayerNumber): void {
    const peer = this.peers.get(player);

    if (!peer || peer.announced) {
      return;
    }

    peer.announced = true;

    // The slave's own "peer" is the host; only a host announces joined slaves.
    if (this.role === 'host') {
      this.emit('peerJoined', player);
    }
  }

  private safeSend(peer: Peer, wire: string): void {
    try {
      peer.conn.send(wire);
    } catch {
      peer.channelOpen = false;
    }
  }

  private hostPeer(): Peer | undefined {
    if (this.role !== 'slave') {
      return undefined;
    }

    return this.peers.get(this.selfPlayer);
  }

  private teardownPeer(peer: Peer): void {
    peer.held = null;
    try {
      peer.conn.destroy();
    } catch {
      // Already torn down.
    }
  }
}
