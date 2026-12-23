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

/**
 * Runs what sends the cookie or changes it when this tab's turn comes, so that the next one sends
 * the cookie this one was given.
 */
async function inTurn<T>(run: () => Promise<T>): Promise<T> {
  // Absent from older browsers, and from a page served over plain http.
  if (!('locks' in navigator)) {
    return run();
  }
  try {
    return await navigator.locks.request(
      LOCK,
      { signal: AbortSignal.timeout(TURN_TIMEOUT_MS) },
      run,
    );
  } catch (error) {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return run();
    }
    throw error;
  }
}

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
  let asked = await inTurn(ask);
  if (asked.unsettled) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_AFTER_MS));
    asked = await inTurn(ask);
  }
  const { answer } = asked;
  if (answer.response?.status === 401) {
    forgetSession();
  } else if (answer.data) {
    noteSession();
  }
  return answer;
}

/**
 * The `fetch` of a request whose answer opens a session in place of the one it is asked from.
 *
 * The server refuses the old session before the browser holds the new cookie. A request already on
 * its way, an autosave most often, is answered 401 in between, and the renewal it asks for would
 * send the old cookie: refused, it signs out someone who has just proven who they are. Holding the
 * turn makes that renewal wait, in every tab. It is held for the request alone, never while the
 * caller renews to send it again, and given up like a renewal's when no answer comes.
 */
export const replaceSession: typeof fetch = (input, init) =>
  new Promise((resolve, reject) => {
    void inTurn(async () => {
      const answer = fetch(input, init);
      answer.then(resolve, reject);
      await Promise.race([
        answer.catch(() => undefined),
        new Promise((giveUp) => setTimeout(giveUp, REQUEST_TIMEOUT_MS)),
      ]);
    }).catch(reject);
  });
