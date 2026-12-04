import { describe, expect, it } from 'vitest';

import { luaTokens } from './lua-tokens';

const tones = (line: string): string[] =>
  luaTokens(line).map((token) => `${token.tone}:${token.text}`);

describe('luaTokens', () => {
  it('gives back the whole line, cut and never changed', () => {
    const line = '    local x = 160 + math.cos(t + i) * 120 -- across';
    expect(
      luaTokens(line)
        .map((token) => token.text)
        .join(''),
    ).toBe(line);
  });

  it('tells a callback, a keyword, a number and a string apart', () => {
    expect(tones('function _draw()')).toEqual([
      'keyword:function',
      'plain: ',
      'callback:_draw',
      'plain:()',
    ]);
    expect(tones('gfx.print("hello naucto", 4)')).toEqual([
      'plain:gfx.print(',
      'string:"hello naucto"',
      'plain:, ',
      'number:4',
      'plain:)',
    ]);
  });

  it('reads nothing inside a comment or a string', () => {
    expect(tones('-- for i = 1, 2 do')).toEqual(['comment:-- for i = 1, 2 do']);
    expect(tones('"end 3"')).toEqual(['string:"end 3"']);
  });

  it('keeps a number inside a name with the name', () => {
    expect(tones('x2 = 1.3')).toEqual(['plain:x2 = ', 'number:1.3']);
  });

  it('answers an empty line with nothing', () => {
    expect(luaTokens('')).toEqual([]);
  });
});
