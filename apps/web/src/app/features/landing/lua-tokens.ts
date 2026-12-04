/** What a piece of a Lua line is, as far as its colour goes. */
export type LuaTone = 'plain' | 'comment' | 'string' | 'number' | 'keyword' | 'local' | 'callback';

export interface LuaToken {
  text: string;
  tone: LuaTone;
}

const TONES: readonly LuaTone[] = ['comment', 'string', 'number', 'keyword', 'local', 'callback'];
/** One group a tone, in the order of `TONES`. A callback is a name the console calls: `_draw`. */
const TOKEN =
  /(--.*$)|("(?:[^"\\]|\\.)*")|(\b\d+(?:\.\d+)?\b)|(\b(?:function|end|for|do|if|then|else|return|while)\b)|(\blocal\b)|(\b_[a-z]+\b)/g;

/** A line of Lua cut into the pieces that take a colour and what lies between them. */
export function luaTokens(line: string): LuaToken[] {
  const tokens: LuaToken[] = [];
  let at = 0;
  for (const match of line.matchAll(TOKEN)) {
    if (match.index > at) {
      tokens.push({ text: line.slice(at, match.index), tone: 'plain' });
    }
    const tone = TONES[match.slice(1).findIndex((group) => group !== undefined)] ?? 'plain';
    tokens.push({ text: match[0], tone });
    at = match.index + match[0].length;
  }
  if (at < line.length) {
    tokens.push({ text: line.slice(at), tone: 'plain' });
  }
  return tokens;
}
