import type { NetPermissions } from './NetPermissions';
import type {
  PlayerNumber,
  SessionRole,
  SessionTransport,
  SessionTransportEvents,
} from './SessionTransport';
import { SharedTableSession } from './SharedTableSession';

type AnyListener = (...args: unknown[]) => void;

// An in-memory star hub that routes frames between a host transport and N slave
// transports with the same semantics as the backend relay, so SharedTableSession
// can be exercised headlessly.
class Hub {
  private host?: MockTransport;
  private readonly slaves = new Map<PlayerNumber, MockTransport>();

  register(transport: MockTransport): void {
    if (transport.role === 'host') {
      this.host = transport;
      return;
    }

    this.slaves.set(transport.selfPlayer, transport);
    this.host?.fire('peerJoined', transport.selfPlayer);
  }

  broadcastState(data: unknown): void {
    for (const slave of this.slaves.values()) {
      slave.fire('state', data);
    }
  }

  respondTo(player: PlayerNumber, data: unknown): void {
    this.slaves.get(player)?.fire('response', data);
  }

  sendRequest(from: PlayerNumber, data: unknown): void {
    this.host?.fire('request', from, data);
  }
}

class MockTransport implements SessionTransport {
  private readonly listeners = new Map<keyof SessionTransportEvents, Set<AnyListener>>();

  constructor(
    public readonly role: SessionRole,
    public readonly selfPlayer: PlayerNumber,
    private readonly hub: Hub,
  ) {}

  broadcastState(data: unknown): void {
    this.hub.broadcastState(data);
  }

  respondTo(player: PlayerNumber, data: unknown): void {
    this.hub.respondTo(player, data);
  }

  sendRequest(data: unknown): void {
    this.hub.sendRequest(this.selfPlayer, data);
  }

  on<E extends keyof SessionTransportEvents>(event: E, listener: SessionTransportEvents[E]): void {
    const set = this.listeners.get(event) ?? new Set<AnyListener>();
    set.add(listener as AnyListener);
    this.listeners.set(event, set);
  }

  off<E extends keyof SessionTransportEvents>(event: E, listener: SessionTransportEvents[E]): void {
    this.listeners.get(event)?.delete(listener as AnyListener);
  }

  fire<E extends keyof SessionTransportEvents>(
    event: E,
    ...args: Parameters<SessionTransportEvents[E]>
  ): void {
    this.listeners.get(event)?.forEach((listener) => {
      listener(...args);
    });
  }

  destroy(): void {
    this.listeners.clear();
  }
}

// Drain the microtask cascade (write request -> host apply -> ack/patch -> rollback).
const flush = async (): Promise<void> => {
  for (let i = 0; i < 5; i++) {
    await Promise.resolve();
  }
};

function makeSession(
  role: SessionRole,
  player: PlayerNumber,
  hub: Hub,
  permissions?: NetPermissions,
): SharedTableSession {
  const transport = new MockTransport(role, player, hub);
  const session = new SharedTableSession(transport, permissions);
  hub.register(transport);
  return session;
}

/**
 * A slave whose acks the test delivers by hand, so a path can stay in flight across writes, which
 * the auto-acking Hub settles at once.
 */
function manualSlave(): {
  sent: { reqId: string; ops: Record<string, unknown>[] }[];
  fire: (event: string, ...args: unknown[]) => void;
  slave: SharedTableSession;
} {
  const sent: { reqId: string; ops: Record<string, unknown>[] }[] = [];
  const handlers = new Map<string, AnyListener>();
  const transport: SessionTransport = {
    role: 'slave',
    selfPlayer: 2,
    broadcastState: () => {},
    respondTo: () => {},
    sendRequest: (data) => sent.push(data as { reqId: string; ops: Record<string, unknown>[] }),
    on: (event, listener) => {
      handlers.set(event, listener as AnyListener);
    },
    off: () => {},
    destroy: () => {},
  };
  const fire = (event: string, ...args: unknown[]): void => handlers.get(event)?.(...args);

  return { sent, fire, slave: new SharedTableSession(transport) };
}

describe('SharedTableSession', () => {
  it('propagates a host write to a slave as a patch', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);

    host.setValue('score', 10);
    await flush();

    expect(slave.getValue('score')).toBe(10);
  });

  it('bootstraps a late-joining slave with a snapshot', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);

    host.setValue('score', 42);
    await flush();

    const slave = makeSession('slave', 2, hub);

    expect(slave.getValue('score')).toBe(42);
  });

  it('buffers live state until the snapshot so a joiner never reads a half-populated table', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);

    // Host seeds a table whose two sides are owned by different players.
    host.setValue('pads.left', 10);
    host.setValue('pads.right', 20);
    await flush();

    // Reproduce the real race: a live patch for the host's own side reaches the
    // joiner before its baseline snapshot. Wire the session, deliver the patch,
    // then register (which fires peerJoined -> snapshot).
    const transport = new MockTransport('slave', 2, hub);
    const slave = new SharedTableSession(transport);
    transport.fire('state', {
      kind: 'patch',
      ops: [{ path: 'pads.left', op: 'set', value: 11, version: 2 }],
    });

    // Nothing applied yet: net.state.pads must not appear half-populated.
    expect(slave.getValue('pads.left')).toBeUndefined();
    expect(slave.getValue('pads.right')).toBeUndefined();
    expect(slave.isContainer('pads')).toBe(false);

    hub.register(transport);

    // Snapshot brought both sides; the buffered patch replays on top.
    expect(slave.getValue('pads.right')).toBe(20);
    expect(slave.getValue('pads.left')).toBe(11);
  });

  it('lets a client that wrote before its snapshot write the path again once refused', async () => {
    const { sent, fire, slave } = manualSlave();

    // The host already holds the path, so this write is made against a version it will refuse.
    slave.setValue('pads.right', 5);
    await flush();
    fire('response', {
      kind: 'snapshot',
      entries: [{ path: 'pads.right', value: 76, version: 3 }],
    });
    fire('response', {
      kind: 'write-nack',
      reqId: sent[0]!.reqId,
      rejected: [{ path: 'pads.right', reason: 'conflict' }],
    });
    expect(slave.getValue('pads.right')).toBe(76);

    slave.setValue('pads.right', 70);
    await flush();
    expect(sent[1]!.ops[0]).toMatchObject({ path: 'pads.right', value: 70, baseVersion: 3 });
  });

  it('coalesces streamed writes to an in-flight path instead of throwing', async () => {
    const { sent, fire, slave } = manualSlave();
    fire('response', { kind: 'snapshot', entries: [{ path: 'pads.right', value: 0, version: 1 }] });

    slave.setValue('pads.right', 5);
    await flush();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.ops[0]).toMatchObject({ path: 'pads.right', value: 5, baseVersion: 1 });

    // More writes while the first is still in flight must not throw; they coalesce.
    expect(() => {
      slave.setValue('pads.right', 6);
    }).not.toThrow();
    expect(() => {
      slave.setValue('pads.right', 7);
    }).not.toThrow();
    await flush();
    expect(sent).toHaveLength(1); // nothing new sent while in flight
    expect(slave.getValue('pads.right')).toBe(7); // local prediction is the latest

    // The ack settles the version; the coalesced latest is then sent once.
    fire('response', {
      kind: 'write-ack',
      reqId: sent[0]!.reqId,
      results: [{ path: 'pads.right', version: 2 }],
    });
    await flush();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.ops[0]).toMatchObject({ path: 'pads.right', value: 7, baseVersion: 2 });
  });

  it('rolls a coalesced write back to the last good value after an interleaved flush', async () => {
    const { sent, fire, slave } = manualSlave();
    fire('response', {
      kind: 'snapshot',
      entries: [
        { path: 'a', value: 100, version: 1 },
        { path: 'b', value: 200, version: 1 },
      ],
    });

    // "a" goes in flight.
    slave.setValue('a', 101);
    await flush();
    const firstReq = sent[0]!.reqId;

    // Coalesce a second write to "a" while an unrelated write to "b" flushes in between.
    slave.setValue('a', 102);
    slave.setValue('b', 201);
    await flush();
    expect(sent).toHaveLength(2);

    // Acking the first "a" write settles the version and sends the coalesced 102.
    fire('response', { kind: 'write-ack', reqId: firstReq, results: [{ path: 'a', version: 2 }] });
    await flush();
    expect(sent).toHaveLength(3);
    expect(sent[2]!.ops[0]).toMatchObject({ path: 'a', value: 102, baseVersion: 2 });

    // The host rejects the coalesced write: it must roll back to 101 (the last
    // host-accepted value), never to the rejected prediction 102.
    fire('response', {
      kind: 'write-nack',
      reqId: sent[2]!.reqId,
      rejected: [{ path: 'a', reason: 'conflict' }],
    });
    await flush();
    expect(slave.getValue('a')).toBe(101);
  });

  it('deletes an in-flight path against the acked version, not a stale zero', async () => {
    const { sent, fire, slave } = manualSlave();
    fire('response', { kind: 'snapshot', entries: [{ path: 'pads.right', value: 0, version: 1 }] });

    // "pads.right" goes in flight.
    slave.setValue('pads.right', 5);
    await flush();
    expect(sent).toHaveLength(1);

    // Delete it while the set is still in flight: the delete is coalesced and the
    // local entry is removed, so its version can only come from the ack.
    slave.deleteSubtree('pads.right');
    await flush();
    expect(sent).toHaveLength(1); // nothing new sent while in flight

    // Ack settles the set at version 2; the deferred delete must be sent based on
    // that version, otherwise the host nacks it and resurrects the deleted value.
    fire('response', {
      kind: 'write-ack',
      reqId: sent[0]!.reqId,
      results: [{ path: 'pads.right', version: 2 }],
    });
    await flush();
    expect(sent).toHaveLength(2);
    expect(sent[1]!.ops[0]).toMatchObject({ path: 'pads.right', op: 'del', baseVersion: 2 });
  });

  it('drops a malformed write frame instead of throwing or storing a non-scalar', () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    makeSession('slave', 2, hub);

    // A buggy/malicious peer sends ops as a non-array: the host must not throw.
    expect(() => {
      hub.sendRequest(2, { kind: 'write', reqId: 'x', ops: 5 });
    }).not.toThrow();

    // A non-scalar op value must be rejected rather than stored and broadcast.
    hub.sendRequest(2, {
      kind: 'write',
      reqId: 'y',
      ops: [{ path: 'p', op: 'set', value: { nested: true }, baseVersion: 0 }],
    });
    expect(host.getValue('p')).toBeUndefined();
  });

  it("ignores the host's echo of a value the client is still driving", async () => {
    const { fire, slave } = manualSlave();
    fire('response', { kind: 'snapshot', entries: [{ path: 'pads.right', value: 0, version: 1 }] });

    slave.setValue('pads.right', 5);
    await flush(); // pads.right now in flight
    slave.setValue('pads.right', 9); // newer local prediction (coalesced)

    // The host echoes the older value back; the owner must keep its prediction.
    fire('state', {
      kind: 'patch',
      ops: [{ path: 'pads.right', op: 'set', value: 5, version: 2 }],
    });
    expect(slave.getValue('pads.right')).toBe(9);

    // A host-owned path (nothing pending locally) still applies normally.
    fire('state', { kind: 'patch', ops: [{ path: 'ball.x', op: 'set', value: 42, version: 2 }] });
    expect(slave.getValue('ball.x')).toBe(42);
  });

  it('rejects a client write to a path without CLIENT_WRITE and rolls it back', async () => {
    const hub = new Hub();
    const perms: NetPermissions = {
      canClientWrite: (path) => path !== 'score',
      canClientRead: () => true,
    };
    const host = makeSession('host', 1, hub, perms);
    const slave = makeSession('slave', 2, hub);
    const errors: { path: string; reason: string }[] = [];
    slave.onError((path, reason) => errors.push({ path, reason }));

    slave.setValue('score', 99);
    await flush();

    expect(slave.getValue('score')).toBeUndefined(); // optimistic write rolled back
    expect(host.getValue('score')).toBeUndefined(); // never applied on the host
    expect(errors).toContainEqual({ path: 'score', reason: 'forbidden' });

    // A permitted path still writes through.
    slave.setValue('players.2.x', 5);
    await flush();
    expect(host.getValue('players.2.x')).toBe(5);
  });

  it('withholds a server-private path from the client snapshot', async () => {
    const hub = new Hub();
    const perms: NetPermissions = {
      canClientWrite: () => true,
      canClientRead: (path) => path !== 'secret',
    };
    const host = makeSession('host', 1, hub, perms);

    host.setValue('secret', 42);
    host.setValue('public', 7);
    await flush();

    const slave = makeSession('slave', 2, hub); // register fires the host snapshot
    expect(slave.getValue('public')).toBe(7);
    expect(slave.getValue('secret')).toBeUndefined();
  });

  it('withholds a server-private path from live broadcasts', async () => {
    const hub = new Hub();
    const perms: NetPermissions = {
      canClientWrite: () => true,
      canClientRead: (path) => path !== 'secret',
    };
    const host = makeSession('host', 1, hub, perms);
    const slave = makeSession('slave', 2, hub);

    host.setValue('secret', 1);
    host.setValue('visible', 2);
    await flush();

    expect(slave.getValue('visible')).toBe(2);
    expect(slave.getValue('secret')).toBeUndefined();
  });

  it('applies a slave write through the host and acks it', async () => {
    const hub = new Hub();
    makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);

    slave.setValue('players.alice.x', 5);
    await flush();

    expect(slave.getValue('players.alice.x')).toBe(5);
  });

  it('nacks a conflicting slave write and rolls it back', async () => {
    const hub = new Hub();
    makeSession('host', 1, hub);
    const slaveA = makeSession('slave', 2, hub);
    const slaveB = makeSession('slave', 3, hub);

    const errors: { path: string; reason: string }[] = [];
    slaveB.onError((path, reason) => errors.push({ path, reason }));

    // Both write "x" off the same base version before either is reconciled; the
    // host applies A first, so B's stale-based write is rejected.
    slaveA.setValue('x', 1);
    slaveB.setValue('x', 2);
    await flush();

    expect(errors).toEqual([{ path: 'x', reason: 'conflict' }]);
    expect(slaveB.getValue('x')).toBe(1);
    expect(slaveA.getValue('x')).toBe(1);
  });

  it('rolls a nacked write back to the host value that arrived while it was pending', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);
    host.setValue('x', 1);
    await flush();

    host.setValue('x', 2);
    slave.setValue('x', 3);
    await flush();

    expect(slave.getValue('x')).toBe(2);
    slave.setValue('x', 4);
    await flush();
    expect(host.getValue('x')).toBe(4);
  });

  it('relays a custom event from a slave to other peers, not the sender', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slaveA = makeSession('slave', 2, hub);
    const slaveB = makeSession('slave', 3, hub);

    const hostSeen: unknown[] = [];
    const aSeen: unknown[] = [];
    const bSeen: unknown[] = [];
    host.onEvent('ping', (_from, payload) => hostSeen.push(payload));
    slaveA.onEvent('ping', (_from, payload) => aSeen.push(payload));
    slaveB.onEvent('ping', (_from, payload) => bSeen.push(payload));

    slaveA.emit('ping', { n: 1 });
    await flush();

    expect(hostSeen).toEqual([{ n: 1 }]);
    expect(bSeen).toEqual([{ n: 1 }]);
    expect(aSeen).toEqual([]);
  });

  it('fires namespaced change listeners', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);

    const hits: string[] = [];
    slave.onChange('players.*', (path) => hits.push(path));

    host.setValue('players.alice', 1);
    host.setValue('score', 9);
    await flush();

    expect(hits).toEqual(['players.alice']);
  });

  it('brings a rejoining slave up to the state it missed, without a second join', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);
    host.setValue('a', 1);
    host.setValue('b', 1);
    await flush();
    const joins: number[] = [];
    host.onPeer('joined', (id) => joins.push(id));

    const live = hub.broadcastState.bind(hub);
    hub.broadcastState = () => undefined;
    host.setValue('a', 2);
    host.deleteSubtree('b');
    await flush();
    hub.broadcastState = live;
    (host as unknown as { transport: MockTransport }).transport.fire('peerRejoined', 2);

    expect(slave.getValue('a')).toBe(2);
    expect(slave.getValue('b')).toBeUndefined();
    expect(joins).toEqual([]);
  });

  it('rolls a refused write back to nothing when a later snapshot no longer holds its path', async () => {
    const { sent, fire, slave } = manualSlave();
    fire('response', {
      kind: 'snapshot',
      entries: [{ path: 'pads.right', value: 76, version: 1 }],
    });
    slave.setValue('pads.right', 70);
    await flush();

    fire('response', { kind: 'snapshot', entries: [] });
    expect(slave.getValue('pads.right')).toBe(70);
    fire('response', {
      kind: 'write-nack',
      reqId: sent[0]!.reqId,
      rejected: [{ path: 'pads.right', reason: 'conflict' }],
    });
    expect(slave.getValue('pads.right')).toBeUndefined();

    slave.setValue('pads.right', 5);
    await flush();
    expect(sent[1]!.ops[0]).toMatchObject({ path: 'pads.right', value: 5, baseVersion: 0 });
  });

  it('stops calling a change listener once it unsubscribes', () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const hits: string[] = [];
    const off = host.onChange('score', (path) => hits.push(path));

    host.setValue('score', 1);
    off();
    host.setValue('score', 2);

    expect(hits).toEqual(['score']);
  });

  it('notifies the host when a peer joins', () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);

    const joined: number[] = [];
    host.onPeer('joined', (id) => joined.push(id));

    makeSession('slave', 2, hub);

    expect(joined).toEqual([2]);
  });

  it('serializes a lock and grants a waiting slave on release', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);

    const order: string[] = [];
    host.acquireLock('score', () => order.push('host'));
    slave.acquireLock('score', () => order.push('slave'));
    await flush();

    expect(order).toEqual(['host']);

    host.releaseLock('score');
    await flush();

    expect(order).toEqual(['host', 'slave']);
  });

  it("applies a guest's writes before the release it made after them", async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slaveA = makeSession('slave', 2, hub);
    const slaveB = makeSession('slave', 3, hub);

    const order: string[] = [];
    let seenByB: unknown = 'unread';
    host.onChange('coins.3.taken', () => order.push('write'));
    host.acquireLock('coins', () => order.push('host'));
    slaveA.acquireLock('coins', () => {
      slaveA.setValue('coins.3.taken', true);
      slaveA.releaseLock('coins');
    });
    slaveB.acquireLock('coins', () => {
      order.push('B');
      seenByB = slaveB.getValue('coins.3.taken');
    });
    await flush();

    expect(order).toEqual(['host']);

    host.releaseLock('coins');
    await flush();

    expect(order).toEqual(['host', 'write', 'B']);
    expect(seenByB).toBe(true);
  });

  it("delivers a guest's write before the event it emitted after it", async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slaveA = makeSession('slave', 2, hub);
    const slaveB = makeSession('slave', 3, hub);

    const hostOrder: string[] = [];
    const bOrder: string[] = [];
    host.onChange('score', () => hostOrder.push('state'));
    host.onEvent('scored', () => hostOrder.push('event'));
    slaveB.onChange('score', () => bOrder.push('state'));
    slaveB.onEvent('scored', () => bOrder.push('event'));

    slaveA.setValue('score', 1);
    slaveA.emit('scored', {});
    await flush();

    expect(hostOrder).toEqual(['state', 'event']);
    expect(bOrder).toEqual(['state', 'event']);
  });

  it('serializes a queue across host and slave, FIFO', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);

    slave.queuePush('events', 'a');
    host.queuePush('events', 'b');
    await flush();

    const popped: unknown[] = [];
    host.queuePop('events', (value) => popped.push(value));
    host.queuePop('events', (value) => popped.push(value));
    host.queuePop('events', (value) => popped.push(value));
    await flush();

    expect(popped).toEqual(['a', 'b', undefined]);
  });

  it('returns a popped value to a slave', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);
    host.queuePush('q', 42);

    let got: unknown;
    slave.queuePop('q', (value) => {
      got = value;
    });
    await flush();

    expect(got).toBe(42);
  });

  it('replicates queue contents and lock ownership to slaves for local reads', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);

    host.queuePush('events', 'a');
    host.queuePush('events', 'b');
    host.acquireLock('turn', () => undefined);
    await flush();

    expect(slave.queueLength('events')).toBe(2);
    expect(slave.queuePeek('events')).toBe('a');
    expect(slave.isLocked('turn')).toBe(true);
  });

  it('parses a queue once until it changes', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);

    host.queuePush('events', 'a');
    await flush();

    const parse = vi.spyOn(JSON, 'parse');
    expect(slave.queueLength('events')).toBe(1);
    expect(slave.queuePeek('events')).toBe('a');
    expect(parse).toHaveBeenCalledTimes(1);

    host.queuePush('events', 'b');
    await flush();
    parse.mockClear();

    expect(slave.queueLength('events')).toBe(2);
    expect(slave.queuePeek('events')).toBe('a');
    expect(parse).toHaveBeenCalledTimes(1);
    parse.mockRestore();
  });

  it('bootstraps object contents to a late-joining slave via the snapshot', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    host.declareObject('events', 'queue');
    host.queuePush('events', 'x');
    host.declareObject('turn', 'lock');
    host.acquireLock('turn', () => undefined);
    await flush();

    const slave = makeSession('slave', 2, hub);
    await flush();

    expect(slave.objectKindAt('events')).toBe('queue');
    expect(slave.queueLength('events')).toBe(1);
    expect(slave.objectKindAt('turn')).toBe('lock');
    expect(slave.isLocked('turn')).toBe(true);
  });

  it('replicates a host object declaration to a slave as a patch, no sidecar frame', async () => {
    const hub = new Hub();
    const frames: unknown[] = [];
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);

    // Every host broadcast must be a patch or an event.
    const transport = new MockTransport('slave', 3, hub);
    transport.on('state', (data) => frames.push(data));
    new SharedTableSession(transport);
    hub.register(transport);

    host.declareObject('respawns', 'queue');
    await flush();

    expect(slave.objectKindAt('respawns')).toBe('queue');
    expect(frames.every((frame) => (frame as { kind: string }).kind !== 'sidecar')).toBe(true);
    expect(frames.some((frame) => (frame as { kind: string }).kind === 'patch')).toBe(true);
  });

  it("gates lock and queue ops on the object path's write permission", async () => {
    const hub = new Hub();
    const perms: NetPermissions = {
      canClientWrite: (path) => path !== 'gate',
      canClientRead: () => true,
    };
    const host = makeSession('host', 1, hub, perms);
    const slave = makeSession('slave', 2, hub);
    const errors: { path: string; reason: string }[] = [];
    slave.onError((path, reason) => errors.push({ path, reason }));

    // A forbidden acquire never grants, and the guest hears about it.
    let granted = false;
    slave.acquireLock('gate', () => {
      granted = true;
    });
    await flush();

    expect(granted).toBe(false);
    expect(host.isLocked('gate')).toBe(false);
    expect(errors).toEqual([{ path: 'gate', reason: 'forbidden' }]);

    // A forbidden push lands nowhere and is reported too.
    slave.queuePush('gate', 'x');
    await flush();

    expect(host.queueLength('gate')).toBe(0);
    expect(errors).toHaveLength(2);
    expect(errors[1]).toEqual({ path: 'gate', reason: 'forbidden' });

    // A forbidden pop still resolves with nil, so game code does not hang, and is reported.
    let popResolved = false;
    let popped: unknown = 'sentinel';
    slave.queuePop('gate', (value) => {
      popResolved = true;
      popped = value;
    });
    await flush();

    expect(popResolved).toBe(true);
    expect(popped).toBeUndefined();
    expect(errors).toHaveLength(3);
    expect(errors[2]).toEqual({ path: 'gate', reason: 'forbidden' });

    // The host itself is always authoritative and unrestricted.
    host.acquireLock('gate', () => undefined);
    expect(host.isLocked('gate')).toBe(true);
  });

  it('nacks and rolls back a client object declaration on a forbidden path', async () => {
    const hub = new Hub();
    const perms: NetPermissions = {
      canClientWrite: (path) => path !== 'gate',
      canClientRead: () => true,
    };
    const host = makeSession('host', 1, hub, perms);
    const slave = makeSession('slave', 2, hub);
    const errors: { path: string; reason: string }[] = [];
    slave.onError((path, reason) => errors.push({ path, reason }));

    slave.declareObject('gate', 'lock'); // forbidden
    await flush();

    expect(slave.objectKindAt('gate')).toBeUndefined(); // optimistic declare rolled back
    expect(host.objectKindAt('gate')).toBeUndefined();
    expect(errors.some((error) => error.reason === 'forbidden')).toBe(true);

    // A permitted path declares through and replicates.
    slave.declareObject('respawns', 'queue');
    await flush();
    expect(host.objectKindAt('respawns')).toBe('queue');
  });

  it("rejects a client set forging an object's owner or contents", async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    makeSession('slave', 2, hub);

    // A peer tries to plant itself as a lock owner directly, bypassing host order.
    hub.sendRequest(2, {
      kind: 'write',
      reqId: 'forge',
      ops: [{ path: 'turn.__netobj__.owner', op: 'set', value: 2, baseVersion: 0 }],
    });

    expect(host.isLocked('turn')).toBe(false);
    expect(host.getValue('turn.__netobj__.owner')).toBeUndefined();
  });

  it("withholds a server-private object's contents from a slave", async () => {
    const hub = new Hub();
    const perms: NetPermissions = {
      canClientWrite: () => true,
      canClientRead: (path) => path !== 'deck',
    };
    const host = makeSession('host', 1, hub, perms);
    const slave = makeSession('slave', 2, hub);

    host.declareObject('deck', 'queue');
    host.queuePush('deck', 'ace');
    await flush();

    // The private object and its contents never reach the client.
    expect(slave.objectKindAt('deck')).toBeUndefined();
    expect(slave.queueLength('deck')).toBe(0);
  });

  it('does not hand a lock back to the peer that left holding and re-requesting it', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);
    host.declareObject('turn', 'lock');

    const order: string[] = [];
    slave.acquireLock('turn', () => order.push('slave'));
    await flush();
    slave.acquireLock('turn', () => order.push('slave again'));
    host.acquireLock('turn', () => order.push('host'));
    await flush();

    (host as unknown as { onPeerLeft(id: number): void }).onPeerLeft(2);
    await flush();

    expect(order).toEqual(['slave', 'host']);
    expect(host.lockOwner('turn')).toBe(1);
  });

  it('hands a re-declared lock to the peer that was waiting for it', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);
    host.declareObject('turn', 'lock');

    const order: string[] = [];
    host.acquireLock('turn', () => order.push('host'));
    slave.acquireLock('turn', () => order.push('slave'));
    await flush();

    host.declareObject('turn', 'lock');
    await flush();

    expect(order).toEqual(['host', 'slave']);
    expect(host.lockOwner('turn')).toBe(2);
  });

  it('releases a nested lock and clears its backing when a peer leaves', async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);
    host.declareObject('coins.1.lock', 'lock');

    const order: string[] = [];
    slave.acquireLock('coins.1.lock', () => order.push('slave'));
    host.acquireLock('coins.1.lock', () => order.push('host')); // queues behind the slave
    await flush();

    expect(order).toEqual(['slave']);
    expect(host.isLocked('coins.1.lock')).toBe(true);

    // The slave drops out while holding the nested lock: the host reclaims it and
    // hands it to the waiting host request.
    (host as unknown as { onPeerLeft(id: number): void }).onPeerLeft(2);
    await flush();

    expect(order).toEqual(['slave', 'host']);
  });

  it("clears a nested object's backing when its subtree is deleted", async () => {
    const hub = new Hub();
    const host = makeSession('host', 1, hub);
    const slave = makeSession('slave', 2, hub);

    host.declareObject('coins.1.lock', 'lock');
    host.setValue('coins.1.x', 5);
    await flush();
    expect(slave.objectKindAt('coins.1.lock')).toBe('lock');

    host.deleteSubtree('coins');
    await flush();

    expect(host.objectKindAt('coins.1.lock')).toBeUndefined();
    expect(slave.objectKindAt('coins.1.lock')).toBeUndefined();
    expect(slave.getValue('coins.1.x')).toBeUndefined();
  });
});
