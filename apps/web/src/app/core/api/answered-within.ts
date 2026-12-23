import { ApiError } from './api-errors';

/** How long a change somebody waits for, with nothing else to do meanwhile, may go unanswered. */
export const ANSWER_MS = 30_000;

/** Nothing came back, in time or at all: the server may have made the change or not. */
export const isUnanswered = (error: unknown): boolean =>
  error instanceof ApiError
    ? error.status === 0
    : error instanceof DOMException && error.name === 'TimeoutError';

/**
 * Gives up on `run` when it is not over after `ms`, whatever it waits for. Its signal drops the
 * request it sent, which the server may have taken all the same: giving up says nothing of that.
 */
export async function answeredWithin<T>(
  ms: number,
  run: (limit: AbortSignal) => Promise<T>,
): Promise<T> {
  const limit = AbortSignal.timeout(ms);
  return Promise.race([
    run(limit),
    new Promise<never>((_, reject) => {
      limit.addEventListener('abort', () => {
        reject(limit.reason as Error);
      });
    }),
  ]);
}
