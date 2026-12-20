import { describe, expect, it } from 'vitest';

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

const opened = (netUi: LocalNetUi, as: 'host' | 'join'): Promise<SharedTableSession | null> =>
  new Promise((resolve) => {
    if (as === 'host') {
      netUi.host({ maxPlayers: 2 }, resolve);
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
    for (let step = 1; step <= 40; step += 1) {
      host?.setValue('ball.x', step);
      await clock.advance(16);
    }
    await clock.advance(500);
    expect(guest?.values()).toEqual({ 'ball.x': 40 });
    const toGuest = messages.filter(({ to }) => to === 2).map(({ due }) => due);
    expect(toGuest).toEqual([...toGuest].sort((a, b) => a - b));
    expect(messages.some(({ lost }) => lost > 0)).toBe(true);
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
});
