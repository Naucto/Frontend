import type { MiniNetBot } from './mini-net-editor.component';

/** The sizes of `docs/content/tutorials/pong/main.lua`. */
const PAD_H = 28;
const BALL_SIZE = 4;
/** Close enough: a paddle chasing the exact pixel would shake. */
const SLACK = 4;

/**
 * A player of the Pong tutorial: its paddle (the host's on the left) follows the ball where its
 * own copy of `net.state` has it, so the second player's misses a ball its copy shows late.
 */
export const pongBot: MiniNetBot = ({ host, values }) => {
  const pad = values[host ? 'pads.left' : 'pads.right'];
  const ball = values['ball.y'];
  if (values.playing !== true || typeof pad !== 'number' || typeof ball !== 'number') {
    return [];
  }
  const gap = ball + BALL_SIZE / 2 - (pad + PAD_H / 2);
  return gap < -SLACK ? ['ArrowUp'] : gap > SLACK ? ['ArrowDown'] : [];
};
