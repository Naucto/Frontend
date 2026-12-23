import { authControllerRefresh } from '@naucto/api-client';

type Renewal = Awaited<ReturnType<typeof authControllerRefresh>>;

const LOCK = 'naucto.session-renewal';
/** How long a tab waits its turn: past it, another tab holds a request that will not end. */
const TURN_TIMEOUT_MS = 10_000;
/** Room for the cookie the winner of a race was given to reach the browser. */
const RETRY_AFTER_MS = 300;

const ask = (): Promise<Renewal> => authControllerRefresh({ credentials: 'include' });

/** With no lock to wait on, a refusal may only mean that another tab was first: it is asked once more. */
async function askTwice(): Promise<Renewal> {
  const answer = await ask();
  if (answer.response?.status !== 401) {
    return answer;
  }
  await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
  return ask();
}

/**
 * Renews the session from its cookie, one tab of the browser at a time.
 *
 * The cookie works once and every tab sends the same one: of two renewals at once the server
 * refuses the second, which is not a session that ended. In turn, the second sends the cookie the
 * first was given.
 */
export async function renewSession(): Promise<Renewal> {
  // Absent from older browsers, and from a page served over plain http.
  if (!('locks' in navigator)) {
    return askTwice();
  }
  try {
    return await navigator.locks.request(
      LOCK,
      { signal: AbortSignal.timeout(TURN_TIMEOUT_MS) },
      ask,
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return askTwice();
    }
    throw error;
  }
}
