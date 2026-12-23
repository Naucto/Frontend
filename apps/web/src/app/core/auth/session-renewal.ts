import { authControllerRefresh } from '@naucto/api-client';

import { readJson, remove, STORAGE_KEYS, writeJson } from '../storage/local-storage';

type Renewal = Awaited<ReturnType<typeof authControllerRefresh>>;

const LOCK = 'naucto.session-renewal';
/** How long a tab waits its turn: past it, the one ahead holds a request that may never end. */
const TURN_TIMEOUT_MS = 10_000;
/** Room for the cookie another tab was given to reach the browser. */
const RETRY_AFTER_MS = 300;

/**
 * Sends the cookie when this tab's turn comes. Those who tire of the same tab ahead wait in a line
 * of their own, so they do not all leave at once with the one cookie.
 */
async function askInTurn(line = 0): Promise<Renewal> {
  const ask = (): Promise<Renewal> => authControllerRefresh({ credentials: 'include' });
  // Absent from older browsers, and from a page served over plain http.
  if (!('locks' in navigator)) {
    return ask();
  }
  try {
    return await navigator.locks.request(
      `${LOCK}.${String(line)}`,
      { signal: AbortSignal.timeout(TURN_TIMEOUT_MS) },
      ask,
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return askInTurn(line + 1);
    }
    throw error;
  }
}

/** Notes that this browser holds a session, which its cookie cannot be read for. */
export function noteSession(): void {
  writeJson(STORAGE_KEYS.hasSession, true);
}

/**
 * Renews the session from its cookie, one tab of the browser at a time.
 *
 * The cookie works once and every tab sends the same one: of two renewals at once the server
 * refuses the second, which is not a session that ended. In turn, the second sends the cookie the
 * first was given. A tab can still be overtaken, by one that waited too long behind it or where
 * there are no locks, so a refusal is asked about once more before it is believed: two requests at
 * most, and a single one for a visitor who was never signed in.
 */
export async function renewSession(): Promise<Renewal> {
  const refused = (answer: Renewal): boolean => answer.response?.status === 401;
  let answer = await askInTurn();
  if (refused(answer) && readJson(STORAGE_KEYS.hasSession, false)) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    answer = await askInTurn();
  }
  if (refused(answer)) {
    remove(STORAGE_KEYS.hasSession);
  } else if (answer.data) {
    noteSession();
  }
  return answer;
}
