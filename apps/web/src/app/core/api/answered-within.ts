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
