import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';

import { EditableGame } from '../game/EditableGame';
import { runMultiplayer } from './multiplayer';

const gameOf = (source: string): EditableGame => {
  const game = new EditableGame(new Y.Doc());
  game.seedDefaults();
  game.setFileText(game.files[0]?.id ?? '', source);
  return game;
};

/** Left hosts, right joins; each then counts its own frames where everyone reads them. */
const LOBBY = `
local ready = false
function start()
  ready = true
  net.on("peer.joined", function(id) print("joined " .. id) end)
  net.on("peer.left", function(id) print("left " .. id) end)
  net.on("ended", function() print("ended") ready = false end)
  net.on("event:hi", function(from, what) print("hi " .. what .. " from " .. from) end)
end
function _update()
  if not ready then
    if input.held("left") then net.host({ max_players = 2 }, start) end
    if input.held("right") then net.join(start) end
    return
  end
  if input.held("up") then net.state["score" .. net.id()] = sys.frame() net.emit("hi", "you") end
end`;

const at = (
  action: string,
  from: number,
  to = from,
): { action: string; from: number; to: number } => ({
  action,
  from,
  to,
});

describe('a game run by several players', () => {
  it('disconnects and lets the game rejoin on a new console before its final leave', async () => {
    const run = await runMultiplayer(gameOf(LOBBY), {
      frames: 40,
      players: [
        { held: [at('left', 1)] },
        {
          held: [at('right', 2), at('right', 12), at('up', 15)],
          disconnects: [{ from: 6, to: 12 }],
          leave: 25,
        },
      ],
    });
    expect(run.events.map(({ frame, player, what }) => [frame, player, what])).toEqual([
      [1, 1, 'hosts'],
      [2, 2, 'joins'],
      [6, 2, 'leaves'],
      [12, 2, 'joins'],
      [25, 2, 'leaves'],
    ]);
    expect(run.players[0]?.console.map((line) => line.text)).toEqual(
      expect.arrayContaining(['joined 2', 'left 2', 'joined 3', 'left 3']),
    );
    expect(run.players[0]?.state).toMatchObject({ score3: 4 });
    expect(run.players[1]?.frames).toBe(13);
  });

  it('drops a waiting join when every console is offline until its next start', async () => {
    const run = await runMultiplayer(gameOf(LOBBY), {
      frames: 20,
      players: [
        { held: [at('right', 1), at('left', 10)], disconnects: [{ from: 3, to: 10 }] },
        { held: [at('right', 12)], disconnects: [{ from: 4, to: 11 }] },
      ],
    });
    expect(run.events.map(({ frame, what }) => [frame, what])).toEqual([
      [1, 'waits for a host'],
      [10, 'hosts'],
      [12, 'joins'],
    ]);
  });

  it('lets them meet, write and hear each other', async () => {
    const run = await runMultiplayer(gameOf(LOBBY), {
      frames: 40,
      players: [{ held: [at('left', 5), at('up', 20)] }, { held: [at('right', 2), at('up', 22)] }],
    });
    expect(run.players.map(({ error, role, id }) => [error, role, id])).toEqual([
      [null, 'host', 1],
      [null, 'slave', 2],
    ]);
    expect(run.events.map(({ frame, player, what }) => [frame, player, what])).toEqual([
      [2, 2, 'waits for a host'],
      [5, 1, 'hosts'],
      [5, 2, 'joins'],
    ]);
    expect(run.players[0]?.console.map((line) => line.text)).toContain('joined 2');
    expect(run.players[1]?.console.map((line) => line.text)).toContain('hi you from 1');
    expect(run.players[0]?.console.map((line) => line.text)).toContain('hi you from 2');
    expect(run.players[1]?.state).toEqual(run.players[0]?.state);
    expect(Object.keys(run.players[0]?.state ?? {}).sort()).toEqual(['score1', 'score2']);
    expect(run.differences).toEqual([]);
  });

  it('tells who leaves, who is refused, and the end of a session its host closes', async () => {
    const run = await runMultiplayer(gameOf(LOBBY), {
      frames: 40,
      players: [
        { held: [at('left', 1)], leave: 30 },
        { held: [at('right', 3)], leave: 10 },
        { held: [at('right', 5), at('right', 15)] },
        { held: [at('right', 22)], join: 20 },
      ],
    });
    expect(run.events.map(({ frame, player, what }) => [frame, player, what])).toEqual([
      [1, 1, 'hosts'],
      [3, 2, 'joins'],
      [5, 3, 'is refused: the session is full'],
      [10, 2, 'leaves'],
      [15, 3, 'joins'],
      [22, 4, 'is refused: the session is full'],
      [30, 1, 'leaves'],
      [30, 3, 'leaves'],
    ]);
    expect(run.players[0]?.console.map((line) => line.text)).toEqual(
      expect.arrayContaining(['joined 2', 'left 2', 'joined 3']),
    );
    expect(run.players[2]?.console.map((line) => line.text)).toContain('ended');
    expect(run.players[0]?.frames).toBe(29);
  });

  it('reports one player\u2019s error and goes on with the others', async () => {
    const run = await runMultiplayer(
      gameOf(`function _update() if input.held("up") then local t = nil t.x = 1 end end`),
      { frames: 10, players: [{}, { held: [at('up', 4)] }] },
    );
    expect(run.players[0]).toMatchObject({ frames: 10, error: null, state: null });
    expect(run.players[1]?.error).toMatchObject({ phase: 'update', line: 1 });
    expect(run.players[1]?.frames).toBe(3);
  });

  it('does not see as a difference what a client may not read', async () => {
    const game = gameOf(
      LOBBY.replace(
        'net.state["score" .. net.id()] = sys.frame()',
        'net.state.deck = 7 net.state.turn = 1',
      ),
    );
    game.setNetAccess('deck', { read: false });
    const run = await runMultiplayer(game, {
      frames: 20,
      players: [{ held: [at('left', 1), at('up', 10)] }, { held: [at('right', 3)] }],
    });
    expect(run.players[1]?.state).toEqual({ turn: 1 });
    expect(run.differences).toEqual([]);
    expect(run.players[0]?.state).toEqual({ deck: 7, turn: 1 });
  });

  it('can delay and lose data while membership stays reliable', async () => {
    const options = {
      frames: 40,
      players: [{ held: [at('left', 5), at('up', 20)] }, { held: [at('right', 2), at('up', 22)] }],
      network: {
        latencyFrames: 2,
        jitterFrames: 1,
        packetLoss: 0.25,
        seed: 17,
        outages: [{ from: 20, to: 22 }],
      },
    } as const;
    const first = await runMultiplayer(gameOf(LOBBY), options);
    const second = await runMultiplayer(gameOf(LOBBY), options);
    expect(first.network).toEqual(second.network);
    expect(first.players.map(({ role, id }) => [role, id])).toEqual([
      ['host', 1],
      ['slave', 2],
    ]);
    expect(first.network).toMatchObject({
      sent: expect.any(Number),
      delivered: expect.any(Number),
      dropped: expect.any(Number),
      pending: 0,
    });
    expect(first.network?.dropped).toBeGreaterThan(0);
  });

  it('gets a joiner\u2019s writes through when the line loses them, as a reliable channel does', async () => {
    const game = gameOf(
      LOBBY.replace(
        'net.state["score" .. net.id()] = sys.frame()',
        'net.state.count = sys.frame()',
      ),
    );
    const run = await runMultiplayer(game, {
      frames: 80,
      players: [{ held: [at('left', 1)] }, { held: [at('right', 3), at('up', 10, 30)] }],
      network: { latencyFrames: 2, packetLoss: 0.5, seed: 3 },
    });
    expect(run.network?.dropped).toBeGreaterThan(0);
    expect(run.network?.pending).toBe(0);
    expect(run.players[0]?.state).toEqual({ count: 30 });
    expect(run.players[1]?.state).toEqual({ count: 30 });
    expect(run.differences).toEqual([]);
  });

  it('settles delayed data after the final frame without stepping the game again', async () => {
    const run = await runMultiplayer(gameOf(LOBBY), {
      frames: 22,
      players: [{ held: [at('left', 5), at('up', 22)] }, { held: [at('right', 2)] }],
      network: { latencyFrames: 60, jitterFrames: 30, seed: 12 },
    });
    expect(run.network?.pending).toBe(0);
    expect(run.players[1]?.state?.score1).toBe(22);
    expect(run.players[1]?.frames).toBe(22);
  });

  it('keeps the old run shape and behavior without network conditions', async () => {
    const run = await runMultiplayer(gameOf(LOBBY), {
      frames: 40,
      players: [{ held: [at('left', 5), at('up', 20)] }, { held: [at('right', 2), at('up', 22)] }],
    });
    expect(run.network).toBeUndefined();
    expect(run.differences).toEqual([]);
  });

  it('names what one player does not have as the host does', async () => {
    const game = gameOf(
      LOBBY.replace('net.state["score" .. net.id()] = sys.frame()', 'net.state.rate = 0 / 0'),
    );
    const run = await runMultiplayer(game, {
      frames: 20,
      players: [{ held: [at('left', 1), at('up', 10)] }, { held: [at('right', 3)] }],
    });
    // Not a number does not travel.
    expect(run.differences.map(({ path, player }) => [path, player])).toEqual([['rate', 2]]);
  });
});
