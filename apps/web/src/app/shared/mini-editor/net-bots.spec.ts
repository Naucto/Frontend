import { describe, expect, it } from 'vitest';

import { TRY_BOTS } from '../../../../../../docs/scripts/api.mjs';
import { NET_BOTS } from './net-bots';

const play = (
  name: string,
  player: number,
  values: Record<string, unknown>,
  host = player === 1,
): readonly string[] => {
  const bot = NET_BOTS[name];
  if (!bot) {
    throw new Error(`no ${name} bot`);
  }
  return bot({ host, player, values });
};

describe('NET_BOTS', () => {
  it('holds a bot under every name a page may give, and none it may not', () => {
    expect(Object.keys(NET_BOTS).sort()).toEqual([...TRY_BOTS].sort());
  });

  it('moves a Pong paddle toward the ball its player sees, the host on the left', () => {
    const values = { playing: true, 'pads.left': 0, 'pads.right': 150, 'ball.y': 100 };
    expect(play('pong', 1, values)).toEqual(['ArrowDown']);
    expect(play('pong', 2, values)).toEqual(['ArrowUp']);
    expect(play('pong', 1, { ...values, playing: false })).toEqual([]);
  });

  it('sends "it" after the nearest square in Tag, and the others away from it', () => {
    const values = {
      it: 1,
      'players.1.x': 10,
      'players.1.y': 10,
      'players.2.x': 100,
      'players.2.y': 50,
    };
    expect(play('tag', 1, values)).toEqual(['ArrowRight', 'ArrowDown']);
    expect(play('tag', 2, values)).toEqual(['ArrowRight', 'ArrowDown']);
    expect(play('tag', 2, { 'players.2.x': 1 })).toEqual([]);
  });

  it('heads for the nearest coin still there in Coin Rush, and stops once there is a winner', () => {
    const values = {
      'players.2.x': 50,
      'players.2.y': 50,
      'coins.1.x': 52,
      'coins.1.y': 10,
      'coins.1.taken': true,
      'coins.2.x': 10,
      'coins.2.y': 52,
    };
    expect(play('coin-rush', 2, values)).toEqual(['ArrowLeft']);
    expect(play('coin-rush', 2, { ...values, winner: 1 })).toEqual([]);
  });
});
