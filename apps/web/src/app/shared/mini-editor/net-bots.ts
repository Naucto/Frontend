import type { MiniNetBot } from './mini-net-editor.component';
import { pongBot } from './pong-bot';

/** The size of a player's square in the Tag and Coin Rush tutorials. */
const SQUARE = 8;
/** Close enough: a square chasing the exact pixel would shake. */
const SLACK = 3;

/** The arrows that move a square by (dx, dy), each axis left alone within the slack. */
const steer = (dx: number, dy: number): string[] => [
  ...(dx < -SLACK ? ['ArrowLeft'] : dx > SLACK ? ['ArrowRight'] : []),
  ...(dy < -SLACK ? ['ArrowUp'] : dy > SLACK ? ['ArrowDown'] : []),
];

/** What sits at `<branch>.<id>.x` and `.y`, by id: each player's square, each coin. */
function positions(
  values: Readonly<Record<string, unknown>>,
  branch: 'players' | 'coins',
): Map<number, { x: number; y: number }> {
  const found = new Map<number, { x: number; y: number }>();
  for (const [path, x] of Object.entries(values)) {
    const id = new RegExp(`^${branch}\\.(\\d+)\\.x$`, 'u').exec(path)?.[1];
    const y = id === undefined ? undefined : values[`${branch}.${id}.y`];
    if (id !== undefined && typeof x === 'number' && typeof y === 'number') {
      found.set(Number(id), { x, y });
    }
  }
  return found;
}

/** A player of the Tag tutorial: "it" runs at the nearest square, the others run from "it". */
const tagBot: MiniNetBot = ({ player, values }) => {
  const all = positions(values, 'players');
  const me = all.get(player);
  const { it } = values;
  if (!me || typeof it !== 'number') {
    return [];
  }
  if (it !== player) {
    const chaser = all.get(it);
    // Straight away from it, a square's width at a time, until a wall stops it.
    return chaser
      ? steer(Math.sign(me.x - chaser.x) * SQUARE, Math.sign(me.y - chaser.y) * SQUARE)
      : [];
  }
  const nearest = [...all]
    .filter(([id]) => id !== player)
    .map(([, square]) => square)
    .sort((a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y))[0];
  return nearest ? steer(nearest.x - me.x, nearest.y - me.y) : [];
};

/** A player of the Coin Rush tutorial: its square goes for the nearest coin still there. */
const coinRushBot: MiniNetBot = ({ player, values }) => {
  const me = positions(values, 'players').get(player);
  if (!me || values.winner !== undefined) {
    return [];
  }
  const coins = [...positions(values, 'coins')]
    .filter(([id]) => values[`coins.${String(id)}.taken`] !== true)
    .map(([, coin]) => coin);
  const nearest = coins.sort(
    (a, b) => Math.hypot(a.x - me.x, a.y - me.y) - Math.hypot(b.x - me.x, b.y - me.y),
  )[0];
  return nearest ? steer(nearest.x - me.x, nearest.y - me.y) : [];
};

/** The bots a page's `{{try:}}` names (`bot=`), by the tutorial each knows. */
export const NET_BOTS: Readonly<Record<string, MiniNetBot>> = {
  pong: pongBot,
  tag: tagBot,
  'coin-rush': coinRushBot,
};
