import { vi } from 'vitest';

/** Takes over `AbortSignal.timeout`, so that a spec says when every limit set so far runs out. */
export function holdLimits(): () => void {
  const limits: AbortController[] = [];
  vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const limit = new AbortController();
    limits.push(limit);
    return limit.signal;
  });
  return () => {
    for (const limit of limits) {
      limit.abort(new DOMException('waited too long', 'TimeoutError'));
    }
  };
}

/** A server that takes requests and never answers one: rejects only what is dropped, as `fetch`. */
export function neverAnswer(): Request[] {
  const taken: Request[] = [];
  globalThis.fetch = ((request: Request) => {
    taken.push(request);
    return new Promise((_, reject) => {
      request.signal.addEventListener('abort', () => {
        reject(request.signal.reason as Error);
      });
    });
  }) as unknown as typeof fetch;
  return taken;
}
