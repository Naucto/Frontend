import { type SessionRole, SharedTableSession } from '@naucto/engine';
import SimplePeer from 'simple-peer/simplepeer.min.js';
import { type Mock, type MockInstance, vi } from 'vitest';

import { SessionSignalingSocket } from './session-signaling-socket';
import type { SyncedSessionTransportOptions } from './synced-session-transport';
import { readRelayUsage, SyncedSessionTransport } from './synced-session-transport';

vi.mock('simple-peer/simplepeer.min.js', () => ({
  default: vi.fn().mockImplementation(function () {
    const handlers: Record<string, (arg?: unknown) => void> = {};
    return {
      on(event: string, cb: (arg?: unknown) => void): void {
        handlers[event] = cb;
      },
      signal: vi.fn(),
      send: vi.fn(),
      destroy: vi.fn(),
      getStats: vi.fn(),
      fire(event: string, arg?: unknown): void {
        handlers[event]?.(arg);
      },
    };
  }),
}));

const PeerMock = SimplePeer as unknown as Mock;

// The Angular unit-test builder refuses `vi.mock` on a relative import, so the real signaling
// socket runs over a stubbed WebSocket and its `send` is spied on the prototype.
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static readonly OPEN = 1;

  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor() {
    FakeWebSocket.instances.push(this);
  }

  send(): void {}

  close(): void {
    this.readyState = 3;
  }
}

interface FakeSignaling {
  opts: {
    onFrame: (frame: unknown) => void;
    onOpen: () => void;
  };
  send: MockInstance;
}

interface FakePeer {
  destroyed?: boolean;
  signal: Mock;
  send: Mock;
  fire: (event: string, arg?: unknown) => void;
}

const options = (role: SessionRole, selfPlayer: number): SyncedSessionTransportOptions => ({
  role,
  selfPlayer,
  signalingUrl: 'ws://signal',
  ticket: 'ticket',
  ticketIssuedAt: Date.now(),
  iceServers: [],
  refreshTicket: async () => null,
});

let signalingSend: MockInstance;

const signaling = (): FakeSignaling => {
  const socket = FakeWebSocket.instances[0]!;
  return {
    opts: {
      onFrame: (frame) => socket.onmessage?.({ data: JSON.stringify(frame) }),
      onOpen: () => socket.onopen?.(),
    },
    send: signalingSend,
  };
};
const peer = (index: number): FakePeer => PeerMock.mock.results[index]!.value as FakePeer;

/** Lets the flushes the sessions queue as microtasks run. */
const settle = async (): Promise<void> => {
  for (let turn = 0; turn < 5; turn++) {
    await Promise.resolve();
  }
};

/**
 * A host and a slave playing over the real transport, with the frames of both routes held until the
 * test delivers them: each route is ordered, and nothing orders one against the other.
 */
class TwoRoutes {
  readonly routes: Record<
    'relayToHost' | 'relayToSlave' | 'channelToHost' | 'channelToSlave',
    unknown[]
  > = { relayToHost: [], relayToSlave: [], channelToHost: [], channelToSlave: [] };
  readonly host: SharedTableSession;
  readonly slave: SharedTableSession;
  private readonly sockets: { host: FakeWebSocket; slave: FakeWebSocket };
  private readonly ends: { host: FakePeer; slave: FakePeer };

  constructor() {
    signalingSend.mockImplementation(function (this: SessionSignalingSocket, frame: unknown) {
      relay(this, frame as { type: string; to?: number });
    });
    const host = new SyncedSessionTransport(options('host', 1));
    const slave = new SyncedSessionTransport(options('slave', 2));
    const hostSocket = (host as unknown as { signaling: SessionSignalingSocket }).signaling;
    const relay = (from: SessionSignalingSocket, frame: { type: string; data?: unknown }): void => {
      if (from === hostSocket) {
        this.routes.relayToSlave.push({ type: frame.type, data: frame.data });
      } else {
        this.routes.relayToHost.push({ ...frame, from: 2 });
      }
    };
    this.host = new SharedTableSession(host);
    this.slave = new SharedTableSession(slave);
    const [hostWs, slaveWs] = FakeWebSocket.instances;
    this.sockets = { host: hostWs!, slave: slaveWs! };
    this.host.setValue('pads.right', 76);
    slaveWs!.onopen?.();
    hostWs!.onmessage?.({ data: JSON.stringify({ type: 'peer-joined', userId: 2 }) });
    this.ends = { slave: peer(0), host: peer(1) };
    this.ends.slave.send.mockImplementation((wire) => this.routes.channelToHost.push(wire));
    this.ends.host.send.mockImplementation((wire) => this.routes.channelToSlave.push(wire));
  }

  open(end: 'host' | 'slave'): void {
    this.ends[end].fire('connect');
  }

  /** Cuts the channel: what was on its way is lost, and a send on it throws. */
  close(): void {
    this.routes.channelToHost.length = 0;
    this.routes.channelToSlave.length = 0;
    for (const end of [this.ends.host, this.ends.slave]) {
      end.destroyed = true;
      end.send.mockImplementation(() => {
        throw new Error('the channel is closed');
      });
      end.fire('close');
    }
  }

  /** Delivers the oldest frame of a route, and lets both sessions send what it leads to. */
  async deliver(route: keyof TwoRoutes['routes']): Promise<void> {
    const frame = this.routes[route].shift();
    if (frame !== undefined) {
      const to = route.endsWith('ToHost') ? 'host' : 'slave';
      if (route.startsWith('relay')) {
        this.sockets[to].onmessage?.({ data: JSON.stringify(frame) });
      } else {
        this.ends[to].fire('data', frame);
      }
    }
    await settle();
  }

  async drain(): Promise<void> {
    const routes = Object.keys(this.routes) as (keyof TwoRoutes['routes'])[];
    while (routes.some((route) => this.routes[route].length > 0)) {
      for (const route of routes) {
        await this.deliver(route);
      }
    }
  }

  destroy(): void {
    this.host.destroy();
    this.slave.destroy();
  }
}

describe('SyncedSessionTransport', () => {
  beforeEach(() => {
    FakeWebSocket.instances = [];
    vi.stubGlobal('WebSocket', FakeWebSocket);
    signalingSend = vi
      .spyOn(SessionSignalingSocket.prototype, 'send')
      .mockImplementation(() => undefined);
    PeerMock.mockClear();
  });

  afterEach(() => {
    signalingSend.mockRestore();
    vi.unstubAllGlobals();
  });

  it('relays a slave request over the WS when no data channel is up', () => {
    const transport = new SyncedSessionTransport(options('slave', 2));

    transport.sendRequest({ move: 1 });

    expect(signaling().send).toHaveBeenCalledWith({ type: 'request', data: { move: 1 } });
    transport.destroy();
  });

  it('emits a relayed request to the host', () => {
    const transport = new SyncedSessionTransport(options('host', 1));
    const received: { from: number; data: unknown }[] = [];
    transport.on('request', (from, data) => received.push({ from, data }));

    signaling().opts.onFrame({ type: 'request', from: 2, data: { a: 1 } });

    expect(received).toEqual([{ from: 2, data: { a: 1 } }]);
    transport.destroy();
  });

  it('emits relayed state to a slave with no data channel', () => {
    const transport = new SyncedSessionTransport(options('slave', 2));
    const states: unknown[] = [];
    transport.on('state', (data) => states.push(data));

    signaling().opts.onFrame({ type: 'state', data: { hp: 5 } });

    expect(states).toEqual([{ hp: 5 }]);
    transport.destroy();
  });

  it('announces a joined peer immediately over the relay (no P2P wait)', () => {
    const transport = new SyncedSessionTransport(options('host', 1));
    const joined: number[] = [];
    transport.on('peerJoined', (id) => joined.push(id));

    signaling().opts.onFrame({ type: 'peer-joined', userId: 2 });

    // peerJoined fires synchronously — the host must be able to push its state
    // snapshot right away, before its own live patches reach the newcomer.
    expect(joined).toEqual([2]);

    transport.broadcastState({ x: 1 });
    expect(signaling().send).toHaveBeenCalledWith({ type: 'state', data: { x: 1 } });

    transport.destroy();
  });

  it('tells a peer joining again apart from a newcomer', () => {
    const transport = new SyncedSessionTransport(options('host', 1));
    const joined: number[] = [];
    const rejoined: number[] = [];
    transport.on('peerJoined', (id) => joined.push(id));
    transport.on('peerRejoined', (id) => rejoined.push(id));

    signaling().opts.onFrame({ type: 'peer-joined', userId: 2 });
    signaling().opts.onFrame({ type: 'peer-joined', userId: 2 });

    expect(joined).toEqual([2]);
    expect(rejoined).toEqual([2]);
    transport.destroy();
  });

  it('keeps the bytes a departed peer had moved in the totals', () => {
    const transport = new SyncedSessionTransport(options('host', 1));
    signaling().opts.onFrame({ type: 'peer-joined', userId: 2 });
    const usage = { relayed: true, bytesSent: 10, bytesReceived: 20 };
    const peers = (transport as unknown as { peers: Map<number, { usage: unknown }> }).peers;
    const joinedPeer = peers.get(2);
    if (joinedPeer) {
      joinedPeer.usage = usage;
    }

    signaling().opts.onFrame({ type: 'peer-left', userId: 2 });

    expect(transport.relayUsage()).toEqual([usage]);
    transport.destroy();
  });

  it('announces a peer it is signalling with, told about it or not', () => {
    const transport = new SyncedSessionTransport(options('host', 1));
    const joined: number[] = [];
    transport.on('peerJoined', (id) => joined.push(id));

    // A signal and nothing else, which is all a peer whose control frame went missing arrives with.
    signaling().opts.onFrame({ type: 'signal', from: 2, data: { sdp: 'x' } });

    expect(joined).toEqual([2]);
    expect(peer(0).signal).toHaveBeenCalledWith({ sdp: 'x' });

    // And only once, however many signals the handshake takes.
    signaling().opts.onFrame({ type: 'signal', from: 2, data: { sdp: 'y' } });
    expect(joined).toEqual([2]);

    transport.destroy();
  });

  it('serialises a broadcast once, however many channels it goes down', () => {
    const transport = new SyncedSessionTransport(options('host', 1));
    signaling().opts.onFrame({ type: 'peer-joined', userId: 2 });
    signaling().opts.onFrame({ type: 'peer-joined', userId: 3 });
    peer(0).fire('connect');
    peer(1).fire('connect');
    signaling().send.mockClear();

    const wire = JSON.stringify({ type: 'state', data: { x: 1 } });
    const stringify = vi.spyOn(JSON, 'stringify');
    transport.broadcastState({ x: 1 });

    expect(peer(0).send).toHaveBeenCalledWith(wire);
    expect(peer(1).send).toHaveBeenCalledWith(wire);
    expect(stringify).toHaveBeenCalledTimes(1);
    expect(signaling().send).not.toHaveBeenCalled();

    stringify.mockRestore();
    transport.destroy();
  });

  it("sends over the data channel once a slave's P2P connects", () => {
    const transport = new SyncedSessionTransport(options('slave', 2));

    signaling().opts.onOpen();
    peer(0).fire('connect');
    signaling().send.mockClear();

    transport.sendRequest({ move: 2 });

    expect(peer(0).send).toHaveBeenCalledWith(
      JSON.stringify({ type: 'request', data: { move: 2 } }),
    );
    expect(signaling().send).not.toHaveBeenCalled();
    transport.destroy();
  });

  it('delivers every frame under loss, in the order sent, a lost one again a round trip later', () => {
    vi.useFakeTimers();
    // Draws go in pairs per frame, the jitter then the loss: every third frame is lost once.
    let draws = 0;
    const random = vi.spyOn(Math, 'random').mockImplementation(() => {
      const frame = Math.floor(draws / 2);
      draws += 1;
      return draws % 2 === 0 && frame % 3 === 1 ? 0 : 0.99;
    });
    const transport = new SyncedSessionTransport(options('slave', 2));
    signaling().opts.onOpen();
    peer(0).fire('connect');
    transport.setImpairment({ latencyMs: 20, loss: 0.5 });
    const moves = (): number[] =>
      peer(0)
        .send.mock.calls.map(
          ([wire]) => JSON.parse(wire as string) as { type: string; data: { move: number } },
        )
        .filter((frame) => frame.type === 'request')
        .map((frame) => frame.data.move);

    for (let move = 0; move < 30; move++) {
      transport.sendRequest({ move });
    }
    vi.advanceTimersByTime(20);
    // The second frame was lost: it and all that follow wait for it.
    expect(moves()).toEqual([0]);
    vi.advanceTimersByTime(40);
    expect(moves()).toEqual(Array.from({ length: 30 }, (_, move) => move));

    random.mockRestore();
    transport.destroy();
    vi.useRealTimers();
  });

  it('holds a frame lost with no added latency back by the round trip measured on the link', () => {
    vi.useFakeTimers();
    let draws = 0;
    const random = vi.spyOn(Math, 'random').mockImplementation(() => {
      const frame = Math.floor(draws / 2);
      draws += 1;
      return draws % 2 === 0 && frame === 1 ? 0 : 0.99;
    });
    const transport = new SyncedSessionTransport(options('slave', 2));
    signaling().opts.onOpen();
    peer(0).fire('connect');
    peer(0).fire('data', JSON.stringify({ type: 'pong', data: Date.now() - 50 }));
    transport.setImpairment({ latencyMs: 0, loss: 0.2 });
    const moves = (): number[] =>
      peer(0)
        .send.mock.calls.map(
          ([wire]) => JSON.parse(wire as string) as { type: string; data: unknown },
        )
        .filter((frame) => frame.type === 'request')
        .map((frame) => (frame.data as { move: number }).move);

    for (let move = 0; move < 3; move++) {
      transport.sendRequest({ move });
    }
    expect(moves()).toEqual([0]);
    vi.advanceTimersByTime(50);
    expect(moves()).toEqual([0]);
    vi.advanceTimersByTime(1);
    expect(moves()).toEqual([0, 1, 2]);

    random.mockRestore();
    transport.destroy();
    vi.useRealTimers();
  });

  describe('moving from the relay to the data channel', () => {
    it('keeps a client writing when its channel opens with the answer to a write still relayed', async () => {
      const game = new TwoRoutes();
      await game.drain();

      game.slave.setValue('pads.right', 76);
      await settle();
      await game.deliver('relayToHost');
      // The host answered over the relay, its own channel not open yet; the slave's opens first.
      game.open('slave');
      await game.drain();
      game.open('host');
      await game.drain();

      game.slave.setValue('pads.right', 70);
      await settle();
      await game.drain();
      expect(game.host.getValue('pads.right')).toBe(70);
      game.destroy();
    });

    it('keeps a value the host wrote once while the slave alone had its channel open', async () => {
      const game = new TwoRoutes();
      await game.drain();

      game.open('slave');
      game.host.setValue('playing', true);
      await settle();
      game.open('host');
      await game.deliver('channelToSlave');
      await game.drain();

      expect(game.slave.getValue('playing')).toBe(true);
      game.destroy();
    });

    it('stops waiting for a relay that never says it has ended', async () => {
      vi.useFakeTimers();
      const game = new TwoRoutes();
      await game.drain();

      game.open('host');
      game.routes.relayToSlave.length = 0;
      game.host.setValue('playing', true);
      await settle();
      await game.drain();
      expect(game.slave.getValue('playing')).toBeUndefined();

      vi.advanceTimersByTime(2000);
      expect(game.slave.getValue('playing')).toBe(true);
      game.destroy();
      vi.useRealTimers();
    });

    it('answers by the relay a write it still held when the channel closed', async () => {
      const game = new TwoRoutes();
      await game.drain();
      game.open('host');
      game.open('slave');
      await game.deliver('channelToHost');
      game.slave.setValue('pads.right', 70);
      await settle();
      await game.deliver('channelToHost');
      expect(game.host.getValue('pads.right')).toBe(76);

      game.close();
      await game.drain();
      expect(game.host.getValue('pads.right')).toBe(70);

      game.slave.setValue('pads.right', 60);
      await settle();
      await game.drain();
      expect(game.host.getValue('pads.right')).toBe(60);
      game.destroy();
    });

    it('stays on the relay when its last frame before the move arrives after the channel closed', () => {
      const transport = new SyncedSessionTransport(options('slave', 2));
      const heard: unknown[] = [];
      transport.on('state', (data) => heard.push(data));
      transport.on('response', (data) => heard.push(data));
      signaling().opts.onOpen();
      peer(0).fire('connect');
      peer(0).fire('data', JSON.stringify({ type: 'handover' }));
      peer(0).fire('data', JSON.stringify({ type: 'response', data: 'held' }));
      expect(heard).toEqual([]);

      peer(0).destroyed = true;
      peer(0).fire('close');
      signaling().opts.onFrame({ type: 'response', data: { kind: 'relay-end' } });
      signaling().opts.onFrame({ type: 'state', data: 'relayed' });

      expect(heard).toEqual(['held', 'relayed']);
      transport.destroy();
    });

    it('hears the relay again once the channel has closed', () => {
      const transport = new SyncedSessionTransport(options('slave', 2));
      const states: unknown[] = [];
      transport.on('state', (data) => states.push(data));
      signaling().opts.onOpen();
      peer(0).fire('connect');
      peer(0).fire('data', JSON.stringify({ type: 'state', data: 1 }));
      // A session with another player still relayed: what this one has by its channel comes twice.
      signaling().opts.onFrame({ type: 'state', data: 1 });
      peer(0).fire('close');
      signaling().opts.onFrame({ type: 'state', data: 2 });

      expect(states).toEqual([1, 2]);
      transport.destroy();
    });

    it('ends with both sides agreeing, whenever each channel opens and whichever route is faster', async () => {
      const diverged: number[] = [];
      for (let seed = 1; seed <= 300; seed++) {
        let state = seed;
        const draw = (below: number): number => {
          state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
          return Math.floor((state / 0x100000000) * below);
        };
        FakeWebSocket.instances = [];
        PeerMock.mockClear();
        const game = new TwoRoutes();
        await game.drain();
        const opens = { slave: draw(60), host: draw(60) };
        const routes = Object.keys(game.routes) as (keyof TwoRoutes['routes'])[];

        let paddle = 76;
        for (let step = 0; step < 80; step++) {
          for (const end of ['slave', 'host'] as const) {
            if (opens[end] === step) {
              game.open(end);
            }
          }
          paddle -= draw(3);
          game.slave.setValue('pads.right', paddle);
          game.host.setValue('ball.x', step);
          if (draw(10) === 0) {
            game.host.setValue(`score.${String(draw(4))}`, step);
          }
          await settle();
          for (let count = draw(4); count > 0; count--) {
            await game.deliver(routes[draw(routes.length)]!);
          }
        }
        await game.drain();
        const agreed =
          game.host.getValue('pads.right') === paddle &&
          JSON.stringify(Object.entries(game.host.values()).sort()) ===
            JSON.stringify(Object.entries(game.slave.values()).sort());
        if (!agreed) {
          diverged.push(seed);
        }
        game.destroy();
      }
      expect(diverged).toEqual([]);
    });
  });
});

describe('readRelayUsage', () => {
  const pair = (extra: Record<string, unknown>): Record<string, unknown> => ({
    type: 'candidate-pair',
    localCandidateId: 'L',
    bytesSent: 1000,
    bytesReceived: 2000,
    ...extra,
  });
  const local = (candidateType: string, id = 'L'): Record<string, unknown> => ({
    type: 'local-candidate',
    id,
    candidateType,
  });

  it('reads the pair ICE settled on and leaves the others alone', () => {
    expect(
      readRelayUsage([
        pair({ localCandidateId: 'other', bytesSent: 99, bytesReceived: 99 }),
        pair({ selected: true }),
        local('host'),
      ]),
    ).toEqual({ relayed: false, bytesSent: 1000, bytesReceived: 2000 });
  });

  it('reads the pair the transport names over any other nominated one', () => {
    expect(
      readRelayUsage([
        { type: 'transport', selectedCandidatePairId: 'P2' },
        pair({ id: 'P2', nominated: true, bytesSent: 5 }),
        pair({ id: 'P3', nominated: true, bytesSent: 7 }),
        local('host'),
      ])?.bytesSent,
    ).toBe(5);
  });

  it('calls a session relayed when our own end holds the allocation', () => {
    expect(readRelayUsage([pair({ nominated: true }), local('relay')])?.relayed).toBe(true);
  });

  it('does not call a session relayed for the other end alone', () => {
    const reports = [
      pair({ selected: true, remoteCandidateId: 'R' }),
      local('host'),
      { type: 'remote-candidate', id: 'R', candidateType: 'relay' },
    ];
    expect(readRelayUsage(reports)?.relayed).toBe(false);
  });

  it('answers nothing while ICE has not settled', () => {
    expect(readRelayUsage([pair({}), local('relay')])).toBeNull();
  });
});
