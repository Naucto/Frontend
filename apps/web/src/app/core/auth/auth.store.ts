import { computed, DestroyRef, inject } from '@angular/core';
import {
  type AccessTokenResponseDto,
  authControllerCompletePendingLink,
  authControllerForgotPassword,
  authControllerLogin,
  authControllerLogout,
  authControllerReauthenticate,
  authControllerRegister,
  authControllerResendVerification,
  authControllerResetPassword,
  authControllerVerifyEmail,
  type CreateUserDto,
  type ProofDto,
  userControllerGetProfile,
  type UserProfileResponseDto,
} from '@naucto/api-client';
import { patchState, signalStore, withComputed, withMethods, withState } from '@ngrx/signals';
import { QueryClient } from '@tanstack/angular-query-experimental';

import { unwrap } from '../api/api-errors';
import { forgetSession, noteSession, renewSession, replaceSession } from './session-renewal';

export type AuthStatus = 'booting' | 'anonymous' | 'authenticated';

interface AuthState {
  /** Kept in memory only — never persisted. */
  accessToken: string | null;
  user: UserProfileResponseDto | null;
  status: AuthStatus;
  sessionExpired: boolean;
  /** Until when the server takes a sensitive change without asking who this is, in epoch ms. */
  recentUntil: number;
}

/** When the server's `recent_for` runs out, a little early: the change still has to travel. */
const recentUntil = ({ recent_for: seconds }: AccessTokenResponseDto): number =>
  Date.now() + (seconds - 15) * 1000;

const KEEP_ALIVE_MS = 10 * 60 * 1000;

const STAFF_ROLES: readonly UserProfileResponseDto['role'][] = ['Moderator', 'Admin'];

/**
 * Authentication: bearer token in memory, refreshed from the httpOnly cookie at
 * boot and whenever a request hits 401. Active users are kept signed in by a
 * periodic refresh; idle ones lapse when the cookie expires.
 */
export const AuthStore = signalStore(
  { providedIn: 'root' },
  withState<AuthState>({
    accessToken: null,
    user: null,
    status: 'booting',
    sessionExpired: false,
    recentUntil: 0,
  }),
  withComputed((state) => ({
    isAuthenticated: computed(() => state.status() === 'authenticated'),
    userId: computed(() => state.user()?.id ?? null),
    displayName: computed(() => state.user()?.nickname ?? state.user()?.username ?? ''),
    role: computed(() => state.user()?.role ?? null),
    /** The suspension the account is under, as the profile last said it. Null in good standing. */
    suspension: computed(() => state.user()?.suspension ?? null),
    /**
     * Whether the account moderates: it may open the read-only staff previews. The backend decides
     * again on every request, so this only keeps the app from drawing what would be refused.
     */
    isStaff: computed(() => STAFF_ROLES.includes(state.user()?.role ?? 'User')),
  })),
  withMethods((store) => {
    const queries = inject(QueryClient);
    // Bookkeeping for this instance only: a prop written through the store would land on the copy
    // the factory was handed, and every reader outside would keep the value it started with.
    let inFlight: Promise<AccessTokenResponseDto | null> | null = null;
    let active = false;
    let keepAlive: ReturnType<typeof setInterval> | null = null;
    const otherTabs =
      typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel('naucto-session');
    inject(DestroyRef).onDestroy(() => {
      otherTabs?.close();
    });

    const applyToken = async (session: AccessTokenResponseDto): Promise<void> => {
      const token = session.access_token;
      try {
        const profile = unwrap(
          await userControllerGetProfile({ headers: { Authorization: `Bearer ${token}` } }),
        );
        patchState(store, {
          accessToken: token,
          user: profile,
          status: 'authenticated',
          sessionExpired: false,
          recentUntil: recentUntil(session),
        });
      } catch (error: unknown) {
        // No caller may be left holding a live token behind a signed-out store.
        clear();
        throw error;
      }
      noteSession();
      startKeepAlive();
    };

    const clear = (expired = false): void => {
      stopKeepAlive();
      // Cached server state is keyed by resource, not by account.
      queries.clear();
      patchState(store, {
        accessToken: null,
        user: null,
        status: 'anonymous',
        sessionExpired: expired,
        recentUntil: 0,
      });
    };

    /** Single-flight refresh using the cookie; resolves the renewed session or null. */
    const renew = (): Promise<AccessTokenResponseDto | null> => {
      inFlight ??= (async () => {
        try {
          const res = await renewSession();
          const session = res.data ? unwrap(res) : undefined;
          if (!session?.access_token) {
            if (res.response?.status === 401 && store.status() === 'authenticated') {
              clear(true);
            }
            return null;
          }
          const token = session.access_token;
          patchState(store, { accessToken: token, recentUntil: recentUntil(session) });
          // The refresh cookie belongs to the origin, not to a tab: one that was signed into
          // elsewhere must not keep acting as the account it still shows.
          if (store.status() === 'authenticated') {
            const me = unwrap(
              await userControllerGetProfile({ headers: { Authorization: `Bearer ${token}` } }),
            );
            if (me.id !== store.user()?.id) {
              clear(true);
              return null;
            }
            patchState(store, { user: me });
          }
          return session;
        } catch {
          return null;
        } finally {
          inFlight = null;
        }
      })();
      return inFlight;
    };

    const refresh = async (): Promise<string | null> => (await renew())?.access_token ?? null;

    /**
     * Goes on with the session an answer opened for the account already signed in: the one it was
     * asked from is over, or no longer the recent one. The cookie of the browser moved on with it,
     * so its other tabs are told to renew, or each would ask again who this is.
     */
    const takeSession = (session: AccessTokenResponseDto): void => {
      noteSession();
      patchState(store, {
        accessToken: session.access_token,
        recentUntil: recentUntil(session),
      });
      otherTabs?.postMessage('renew');
    };

    otherTabs?.addEventListener('message', () => {
      if (store.status() === 'authenticated') {
        void refresh();
      }
    });

    const markActive = (): void => {
      active = true;
    };

    const startKeepAlive = (): void => {
      if (keepAlive || typeof window === 'undefined') {
        return;
      }
      for (const ev of ['mousemove', 'keydown', 'click', 'touchstart']) {
        window.addEventListener(ev, markActive, { passive: true });
      }
      keepAlive = setInterval(() => {
        if (!active) {
          return;
        }
        active = false;
        void refresh();
      }, KEEP_ALIVE_MS);
    };

    const stopKeepAlive = (): void => {
      if (!keepAlive) {
        return;
      }
      clearInterval(keepAlive);
      keepAlive = null;
      for (const ev of ['mousemove', 'keydown', 'click', 'touchstart']) {
        window.removeEventListener(ev, markActive);
      }
    };

    return {
      refresh,
      takeSession,
      /** Called once at startup: silent refresh from the cookie, then profile. */
      async bootstrap(): Promise<void> {
        const session = await renew();
        if (!session) {
          patchState(store, { status: 'anonymous' });
          return;
        }
        try {
          await applyToken(session);
        } catch {
          clear();
        }
      },
      async loginWithPassword(email: string, password: string): Promise<void> {
        const res = unwrap(
          await authControllerLogin({ body: { email, password }, credentials: 'include' }),
        );
        await applyToken(res);
      },
      /**
       * Creates the account, which stays signed out until the link mailed to it is followed.
       * Resolves the address the link went to.
       */
      async register(dto: CreateUserDto): Promise<string> {
        return unwrap(await authControllerRegister({ body: dto })).email;
      },
      /** Follows the link mailed at registration; it only confirms the account but doesn't give the token */
      async verifyEmail(token: string): Promise<void> {
        unwrap(await authControllerVerifyEmail({ body: { token } }));
      },
      /** The server answers the same whether or not the address has an account. */
      async resendVerification(email: string): Promise<void> {
        unwrap(await authControllerResendVerification({ body: { email } }));
      },
      /** The server answers the same whether or not the address has an account. */
      async forgotPassword(email: string): Promise<void> {
        unwrap(await authControllerForgotPassword({ body: { email } }));
      },
      /** Sets the password from a mailed link; every other session ends and this one starts. */
      async resetPassword(token: string, newPassword: string): Promise<void> {
        const res = unwrap(
          await authControllerResetPassword({
            body: { token, newPassword },
            credentials: 'include',
          }),
        );
        await applyToken(res);
      },
      /** Finishes an OAuth flow that already produced a session. */
      completeOAuth(session: AccessTokenResponseDto): Promise<void> {
        return applyToken(session);
      },
      /** Links the outside account that waits under the token to the one the proof opens. */
      async completePendingLink(
        pendingLink: string,
        proof: ProofDto,
        signal?: AbortSignal,
      ): Promise<void> {
        await applyToken(
          unwrap(
            await authControllerCompletePendingLink({
              body: { pendingLink, proof },
              credentials: 'include',
              signal,
            }),
          ),
        );
      },
      /**
       * Whether a sensitive change would go through without asking who this is. It only spares a
       * question: the server decides on the request, and `methodsAsked` reads its refusal.
       */
      isRecent(): boolean {
        return Date.now() < store.recentUntil();
      },
      /** Proves again who is signed in; refused (`PROOF_REFUSED`), the session stays as it was. */
      async reauthenticate(proof: ProofDto): Promise<void> {
        takeSession(
          unwrap(
            await authControllerReauthenticate({
              body: { proof },
              credentials: 'include',
              fetch: replaceSession,
            }),
          ),
        );
      },
      async logout(): Promise<void> {
        try {
          const res = await authControllerLogout({ credentials: 'include' });
          // Only the server can revoke the refresh cookie, and it does so behind a live bearer.
          if (res.response?.status === 401) {
            const token = (await renewSession()).data?.access_token;
            if (token) {
              await authControllerLogout({
                credentials: 'include',
                headers: { Authorization: `Bearer ${token}` },
              });
            }
          }
        } finally {
          forgetSession();
          clear();
        }
      },
      async refreshProfile(): Promise<void> {
        const profile = unwrap(await userControllerGetProfile());
        patchState(store, { user: profile });
      },
      /** Says again that the session is over, to somebody who went on without one. */
      repeatSessionExpired(): void {
        if (store.status() === 'anonymous') {
          patchState(store, { sessionExpired: true });
        }
      },
      dismissSessionExpired(): void {
        patchState(store, { sessionExpired: false });
      },
    };
  }),
);
