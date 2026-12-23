import { authControllerRefresh } from '@naucto/api-client';

type Renewal = Awaited<ReturnType<typeof authControllerRefresh>>;

const LOCK = 'naucto.session-renewal';
/** How long a tab waits its turn: past it, another tab holds a request that will not end. */
const TURN_TIMEOUT_MS = 10_000;
/** Room for the cookie the winner of a race was given to reach the browser. */
const RETRY_AFTER_MS = 300;

const ask = (): Promise<Renewal> => authControllerRefresh({ credentials: 'include' });

/** Where another tab may ask at the same moment, a refusal can mean it was first: asked once more. */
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
    switch (error instanceof DOMException ? error.name : '') {
      // Its turn did not come: it takes it, which tells the tab that held it.
      case 'TimeoutError':
        return navigator.locks.request(LOCK, { steal: true }, askTwice);
      // Another tab took this one's turn, so the cookie sent may be spent and its refusal says
      // nothing: it asks again, after that tab.
      case 'AbortError':
        return renewSession();
      default:
        throw error;
    }
  }
}
