import type { MiniExample, MiniTyping } from '../../shared/mini-editor/mini-editor.component';

/** The frog, seen from the side, as rows of palette indices: four sprites of 8×8, two by two. */
const FROG = [
  '................',
  '..........555...',
  '.........5ff55..',
  '.........5ff5d..',
  '........dd55ddd.',
  '.......dddddddd.',
  '......ddddddd77.',
  '.....dddddddddd.',
  '....ddccccdddd..',
  '...ddcccccddd...',
  '..ddccccccddd...',
  '..dcccccccdd....',
  '.dddcccccddd....',
  '.dd.ddd..dddd...',
  'dd...dd...d.dd..',
  '................',
];

/**
 * The game of the landing's Try it out: sparks circling over a frog that hops along the ground.
 * Three values at the top are there to be changed, and the frog is the ART tab's.
 */
export const TRY_EXAMPLE: MiniExample = {
  lua: `-- try changing these
local sparks = 12
local speed = 2
local colour = 4

function _init()
  print("sparks: " .. sparks)
end

function _draw()
  gfx.clear(15)
  gfx.fill_rect(0, 172, 320, 8, 14)
  local t = sys.time() * speed
  for i = 1, sparks do
    local x = 160 + math.cos(t + i) * 120
    local y = 80 + math.sin(t * 1.3 + i) * 50
    gfx.fill_circle(x, y, 4, colour)
  end
  -- sprite 0 is the frog in the Art tab
  local x = 160 + math.cos(t * 0.5) * 120
  local hop = math.abs(math.sin(t * 3)) * 12
  local flip = math.sin(t * 0.5) > 0
  gfx.draw_sprite(0, x - 16, 140 - hop, 2, 2, flip, false, 2)
end
`,
  assets: {
    sprites: Object.fromEntries(
      [0, 1, 16, 17].map((sprite) => {
        const top = sprite >= 16 ? 8 : 0;
        const left = (sprite % 16) * 8;
        return [String(sprite), FROG.slice(top, top + 8).map((row) => row.slice(left, left + 8))];
      }),
    ),
  },
};

/** What the widget types by itself until the visitor takes over: each value changed, then back. */
export const TRY_TYPING: readonly MiniTyping[] = [
  { find: /local sparks = (\d+)/, text: '24' },
  { find: /local speed = (\d+)/, text: '4' },
  { find: /local colour = (\d+)/, text: '7' },
  { find: /local sparks = (\d+)/, text: '12' },
  { find: /local speed = (\d+)/, text: '2' },
  { find: /local colour = (\d+)/, text: '4' },
];
