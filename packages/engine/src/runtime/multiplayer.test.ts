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
