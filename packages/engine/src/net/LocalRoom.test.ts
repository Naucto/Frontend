import { afterEach, describe, expect, it, vi } from 'vitest';

import { LocalNetUi } from './LocalNetUi';
import { LocalRoom, type RoomClock, type RoomMessage } from './LocalRoom';
import { ALLOW_ALL } from './NetPermissions';
import type { SharedTableSession } from './SharedTableSession';

/** A page's clock that the test moves by hand: what the room asked to be woken at fires on `advance`. */
class HandClock implements RoomClock {
  time = 0;
  private wakes: { at: number; wake: () => void }[] = [];

  now(): number {
    return this.time;
  }

  wakeAt(at: number, wake: () => void): () => void {
    const entry = { at, wake };
    this.wakes.push(entry);
    return () => {
      this.wakes = this.wakes.filter((each) => each !== entry);
    };
  }

  async advance(ms: number): Promise<void> {
    const end = this.time + ms;
    for (;;) {
      await Promise.resolve();
      const next = this.wakes.filter(({ at }) => at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) {
        break;
      }
      this.wakes = this.wakes.filter((each) => each !== next);
      this.time = Math.max(this.time, next.at);
      next.wake();
    }
    this.time = end;
    await Promise.resolve();
  }
}

const opened = (
  netUi: LocalNetUi,
  as: 'host' | 'join',
  maxPlayers = 2,
): Promise<SharedTableSession | null> =>
  new Promise((resolve) => {
    if (as === 'host') {
      netUi.host({ maxPlayers }, resolve);
    } else {
      netUi.join(resolve);
    }
  });

describe('a local room', () => {
  it('lets a join made before anyone hosts in once a host opens, with no dialog', async () => {
    const clock = new HandClock();
    const room = new LocalRoom({ clock, line: { latency: 30 } });
    const left = new LocalNetUi(room, ALLOW_ALL);
    const right = new LocalNetUi(room, ALLOW_ALL);
    const joined = opened(right, 'join');
    const host = await opened(left, 'host');
    const guest = await joined;
    expect([host?.isHost, guest?.isHost]).toEqual([true, false]);
    expect(right.session).toBe(guest);

    host?.setValue('ball.x', 152);
    await clock.advance(29);
    expect(guest?.values()).toEqual({});
    await clock.advance(60);
    expect(guest?.values()).toEqual({ 'ball.x': 152 });
  });

  it('refuses a second host and a joiner past the seats the host opened', async () => {
    const room = new LocalRoom({ clock: new HandClock() });
    expect(await opened(new LocalNetUi(room, ALLOW_ALL), 'host')).not.toBeNull();
    expect(await opened(new LocalNetUi(room, ALLOW_ALL), 'host')).toBeNull();
    expect(await opened(new LocalNetUi(room, ALLOW_ALL), 'join')).not.toBeNull();
    expect(await opened(new LocalNetUi(room, ALLOW_ALL), 'join')).toBeNull();
  });

  it('sends a lost message again after a round trip', async () => {
    const clock = new HandClock();
    const room = new LocalRoom({ clock, line: { latency: 20, loss: 1 } });
    const messages: RoomMessage[] = [];
    room.onMessage((message) => messages.push(message));
    const left = new LocalNetUi(room, ALLOW_ALL);
    const right = new LocalNetUi(room, ALLOW_ALL);
    const host = await opened(left, 'host');
    const guest = await opened(right, 'join');
    await clock.advance(100);
    guest?.setValue('pads.right', 40);
    await clock.advance(59);
    expect(host?.values()).toEqual({});
    await clock.advance(1);
    expect(host?.values()).toEqual({ 'pads.right': 40 });
    // The ack comes back the same way, so the joiner's write is settled and the next one goes out.
    await clock.advance(60);
    guest?.setValue('pads.right', 41);
    await clock.advance(60);
    expect(host?.values()).toEqual({ 'pads.right': 41 });
    await clock.advance(60);

    expect(messages.every(({ lost, due, sentAt }) => lost === 1 && due === sentAt + 60)).toBe(true);
    expect(messages.map(({ from, to, kind }) => [from, to, kind])).toEqual(
      expect.arrayContaining([
        [1, 2, 'response'],
        [2, 1, 'request'],
      ]),
    );
    expect(room.stats).toMatchObject({ pending: 0, dropped: messages.length });
  });

  it('keeps what one player receives in the order it was sent, whatever is lost', async () => {
    const clock = new HandClock();
    const room = new LocalRoom({ clock, line: { latency: 10, jitter: 8, loss: 0.4, seed: 9 } });
    const messages: RoomMessage[] = [];
    room.onMessage((message) => messages.push(message));
    const host = await opened(new LocalNetUi(room, ALLOW_ALL), 'host');
    const guest = await opened(new LocalNetUi(room, ALLOW_ALL), 'join');
    const seen: number[] = [];
    guest?.onChange('ball.x', (_path, value) => {
      if (typeof value === 'number') {
        seen.push(value);
      }
    });
    for (let step = 1; step <= 40; step += 1) {
      host?.setValue('ball.x', step);
      await clock.advance(16);
    }
    await clock.advance(500);
    expect(guest?.values()).toEqual({ 'ball.x': 40 });
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen.at(-1)).toBe(40);
    expect(messages.some(({ lost }) => lost > 0)).toBe(true);
  });

  it('holds back behind a lost message what the host relays while it is on its way', async () => {
    const clock = new HandClock();
    const room = new LocalRoom({ clock, line: { latency: 10, outages: [{ from: 101, to: 101 }] } });
    const host = await opened(new LocalNetUi(room, ALLOW_ALL), 'host', 3);
    const guest = await opened(new LocalNetUi(room, ALLOW_ALL), 'join');
    const other = await opened(new LocalNetUi(room, ALLOW_ALL), 'join');
    await clock.advance(100);
    const heard: unknown[] = [];
    guest?.onEvent('say', (_from, payload) => heard.push(payload));
    other?.emit('say', 'relayed');
    await clock.advance(1);
    host?.emit('say', 'first');
    await clock.advance(100);
    expect(heard).toEqual(['first', 'relayed']);
  });

  it('lets nothing overtake what a line taken away still carries', async () => {
    const clock = new HandClock();
    const room = new LocalRoom({ clock, line: { latency: 100 } });
    const host = await opened(new LocalNetUi(room, ALLOW_ALL), 'host');
    const guest = await opened(new LocalNetUi(room, ALLOW_ALL), 'join');
    await clock.advance(300);
    const heard: unknown[] = [];
    guest?.onEvent('say', (_from, payload) => heard.push(payload));
    host?.emit('say', 'first');
    await clock.advance(10);
    room.setLine(undefined);
    host?.emit('say', 'second');
    await clock.advance(1);
    expect(heard).toEqual([]);
    await clock.advance(100);
    expect(heard).toEqual(['first', 'second']);
  });

  it('delays what crosses during an outage and loses none of it', async () => {
    const clock = new HandClock();
    const room = new LocalRoom({ clock, line: { latency: 10, outages: [{ from: 100, to: 130 }] } });
    const host = await opened(new LocalNetUi(room, ALLOW_ALL), 'host');
    const guest = await opened(new LocalNetUi(room, ALLOW_ALL), 'join');
    await clock.advance(100);
    host?.setValue('ball.x', 1);
    await clock.advance(30);
    expect(guest?.values()).toEqual({});
    await clock.advance(100);
    expect(guest?.values()).toEqual({ 'ball.x': 1 });
    expect(room.stats.pending).toBe(0);
    expect(room.stats.dropped).toBeGreaterThan(0);
  });

  it('opens two seats at least, as a real session does', async () => {
    const room = new LocalRoom({ clock: new HandClock() });
    expect(await opened(new LocalNetUi(room, ALLOW_ALL), 'host', 1)).not.toBeNull();
    expect(room.maxPlayers).toBe(2);
    expect(await opened(new LocalNetUi(room, ALLOW_ALL), 'join')).not.toBeNull();
  });

  it('leaves no timer behind once destroyed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const room = new LocalRoom({ line: { latency: 30 } });
    const host = await opened(new LocalNetUi(room, ALLOW_ALL), 'host');
    await opened(new LocalNetUi(room, ALLOW_ALL), 'join');
    host?.setValue('ball.x', 1);
    await Promise.resolve();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    room.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tells the others who leaves, and the end of a session its host leaves', async () => {
    const room = new LocalRoom({ clock: new HandClock() });
    const left = new LocalNetUi(room, ALLOW_ALL);
    const right = new LocalNetUi(room, ALLOW_ALL);
    await opened(left, 'host');
    const guest = await opened(right, 'join');
    let ended = false;
    guest?.onEnded(() => {
      ended = true;
    });
    left.leave();
    expect(room.hosted).toBe(false);
    expect(room.deliver()).toBe(true);
    expect(ended).toBe(true);
    expect(left.session).toBeNull();
  });

  it('numbers the players of a session opened in an emptied room from 1 again', async () => {
    const room = new LocalRoom({ clock: new HandClock() });
    const left = new LocalNetUi(room, ALLOW_ALL);
    const right = new LocalNetUi(room, ALLOW_ALL);
    await opened(left, 'host');
    await opened(right, 'join');
    left.leave();
    right.leave();
    room.deliver();

    expect((await opened(left, 'host'))?.selfPlayer).toBe(1);
    expect((await opened(right, 'join'))?.selfPlayer).toBe(2);
  });

  it('carries nothing a session sends as it closes after the room is destroyed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const room = new LocalRoom({ line: { latency: 30 } });
    const left = new LocalNetUi(room, ALLOW_ALL);
    await opened(left, 'host');
    await opened(new LocalNetUi(room, ALLOW_ALL), 'join');
    room.destroy();
    left.leave();
    expect(vi.getTimerCount()).toBe(0);
    expect(room.nextDue).toBeNull();
  });
});

afterEach(() => {
  vi.useRealTimers();
});
