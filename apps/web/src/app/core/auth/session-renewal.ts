import { authControllerRefresh } from '@naucto/api-client';

import { readJson, remove, STORAGE_KEYS, writeJson } from '../storage/local-storage';

type Renewal = Awaited<ReturnType<typeof authControllerRefresh>>;

const LOCK = 'naucto.session-renewal';
/** How long a renewal may take: dropped past it, so a request that never ends holds nobody up. */
const REQUEST_TIMEOUT_MS = 20_000;
/** How long a tab waits its turn, for one a phone put to sleep with the lock in its hands. */
const TURN_TIMEOUT_MS = 60_000;
/** Room for the cookie another tab was given to reach the browser. */
const RETRY_AFTER_MS = 300;

/** Sends the cookie, and says whether the answer leaves something to ask again. */
async function ask(): Promise<{ answer: Renewal; unsettled: boolean }> {
  const limit = AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  const answer = await authControllerRefresh({ credentials: 'include', signal: limit });
  const refused = answer.response?.status === 401;
  return {
    answer,
    unsettled:
      (refused && readJson(STORAGE_KEYS.hasSession, false)) || (limit.aborted && !answer.data),
  };
}

/** Sends the cookie when this tab's turn comes, so that it is the one the tab before was given. */
async function askInTurn(): ReturnType<typeof ask> {
  // Absent from older browsers, and from a page served over plain http.
  if (!('locks' in navigator)) {
    return ask();
  }
  try {
    return await navigator.locks.request(
      LOCK,
      { signal: AbortSignal.timeout(TURN_TIMEOUT_MS) },
      ask,
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return ask();
    }
    throw error;
  }
}

/** Notes that this browser holds a session, which its cookie cannot be read for. */
export function noteSession(): void {
  writeJson(STORAGE_KEYS.hasSession, true);
}

export function forgetSession(): void {
  remove(STORAGE_KEYS.hasSession);
}

/**
 * Renews the session from its cookie, one tab of the browser at a time.
 *
 * The cookie works once and every tab sends the same one: of two renewals at once the server
 * refuses the second, which is not a session that ended. In turn, each sends the cookie the one
 * before was given. A tab can still be overtaken, by one that waited too long or where there are
 * no locks, so a refusal is asked about once more before it is believed, and so is a request that
 * was dropped: two requests at most, and a single one for a visitor who was never signed in.
 */
export async function renewSession(): Promise<Renewal> {
  let asked = await askInTurn();
  if (asked.unsettled) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    asked = await askInTurn();
  }
  const { answer } = asked;
  if (answer.response?.status === 401) {
    forgetSession();
  } else if (answer.data) {
    noteSession();
  }
  return answer;
}
