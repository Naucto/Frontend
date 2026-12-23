import {
  type EnvironmentProviders,
  inject,
  makeEnvironmentProviders,
  provideAppInitializer,
} from '@angular/core';
import { client } from '@naucto/api-client';

import { AuthStore } from '../auth/auth.store';
import { AppConfigService } from '../config/app-config';
import { FeaturesService } from '../config/features.service';

const RETRIED = new WeakSet<Request>();
/** Who was signed in when each request left. */
const SENT_BY = new WeakMap<Request, string | null>();

/** The routes under `/auth/` that need a session, and so may meet an expired token like any other. */
const NEEDS_SESSION = /\/auth\/(password|reauthenticate|links(\/[^/]+)?|logout\/others)$/;

/**
 * The sign-in flow itself, whose 401 is an answer about credentials, not an expired token: refreshing
 * on it would loop on a dead session. A 401 from a route that needs a session is refreshed first,
 * so one that still reaches the caller is about what was sent (a wrong current password), unless
 * the refresh failed and the session ended with it.
 */
const isSignInFlow = (url: string): boolean => {
  const path = new URL(url).pathname;
  return path.includes('/auth/') && !NEEDS_SESSION.test(path);
};

/** The code the backend gives a write it refuses because the account is suspended. */
const ACCOUNT_SUSPENDED = 'ACCOUNT_SUSPENDED';

/**
 * Configures the generated fetch client: base URL from runtime config, cookies
 * for the refresh endpoint, bearer header from the in-memory token, and a
 * single-flight 401 → refresh → retry-once interceptor.
 */
export function provideApiClient(): EnvironmentProviders {
  return makeEnvironmentProviders([
    provideAppInitializer(async () => {
      const config = inject(AppConfigService);
      const auth = inject(AuthStore);
      const features = inject(FeaturesService);
      // One ordered boot: runtime config → client → session → features. Initializers otherwise run
      // concurrently, and the last two both need the client already pointed somewhere.
      await config.load();
      client.setConfig({
        baseUrl: config.config().apiUrl,
        credentials: 'include',
        throwOnError: false,
      });

      client.interceptors.request.use((request: Request) => {
        SENT_BY.set(request, auth.userId());
        const token = auth.accessToken();
        if (token && !request.headers.has('Authorization')) {
          request.headers.set('Authorization', `Bearer ${token}`);
        }
        return request;
      });

      client.interceptors.response.use(async (response: Response) => {
        // A refused write is how a tab learns its account was suspended since it last read the
        // profile. Reading it again puts the band up and turns the write controls into their
        // explanation. The caller still gets the refusal and says so itself.
        if (response.status === 403 && auth.isAuthenticated() && !auth.suspension()) {
          const body = (await response
            .clone()
            .json()
            .catch(() => null)) as { code?: unknown } | null;
          if (body?.code === ACCOUNT_SUSPENDED) {
            void auth.refreshProfile().catch(() => undefined);
          }
        }
        return response;
      });

      client.interceptors.response.use(async (response: Response, request: Request, options) => {
        if (response.status !== 401 || isSignInFlow(request.url) || RETRIED.has(request)) {
          return response;
        }
        if (!auth.accessToken()) {
          return response;
        }
        const token = await auth.refresh();
        // Refused late, after somebody else signed in over the page, it must not go again as them.
        if (!token || SENT_BY.get(request) !== auth.userId()) {
          return response;
        }
        // Fetch has spent the request's body by the time a response exists, so the retry is built
        // from the resolved options, which still carry the bytes, and cannot be a copy of the
        // request — that constructor refuses one it has already used. The headers come from there
        // too: the request's own name the boundary its form was cut with, and a form sent again is
        // cut anew, so the server would find no file in it.
        const retry = new Request(request.url, {
          method: request.method,
          credentials: request.credentials,
          headers: new Headers(options.headers),
          body: options.serializedBody ?? (options.body as BodyInit | undefined),
          signal: request.signal,
        });
        retry.headers.set('Authorization', `Bearer ${token}`);
        RETRIED.add(retry);
        // Sent the way the first try was: one that replaces the session holds the renewals back.
        return (options.fetch ?? fetch)(retry);
      });

      await auth.bootstrap();
      await features.load();
    }),
  ]);
}
