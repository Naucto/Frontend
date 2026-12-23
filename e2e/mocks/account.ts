import type { Page, Route } from '@playwright/test';

import { uuidOf } from '../../packages/api-client/testing';
import { answer, mockSignedIn } from './session';

/**
 * On the page and on its context: a popup is a page of its own, which the page's routes do not
 * reach, and the page's own catch-all answers before the context's.
 */
async function routeEverywhere(
  page: Page,
  url: string,
  handler: (route: Route) => Promise<void>,
): Promise<void> {
  await page.route(url, handler);
  await page.context().route(url, handler);
}

type Provider = 'google' | 'github' | 'microsoft';

/** The account under test and how lately it proved itself, as the server would hold them. */
export interface MockAccount {
  password: string | null;
  links: { id: string; provider: Provider; label: string; createdAt: string }[];
  recent: boolean;
  /** Which account the person picks in a provider's window; null closes the window instead. */
  picks: string | null;
  /** The provider's page waits for a press on its Continue instead of going straight back. */
  waits: boolean;
  /** Every change the server took, in order. */
  took: string[];
}

interface Proof {
  password?: string;
  google?: { code: string };
  github?: { code: string };
  microsoft?: { token: string };
}

/** Who a provider said this is: the mock's codes and tokens are the account's own label. */
const outsideOf = (proof: Proof): { provider: Provider; label: string } | null => {
  if (proof.google) {
    return { provider: 'google', label: proof.google.code };
  }
  if (proof.github) {
    return { provider: 'github', label: proof.github.code };
  }
  return proof.microsoft ? { provider: 'microsoft', label: proof.microsoft.token } : null;
};

const PATHS: Record<Provider, string> = {
  google: '/oauth/google/callback',
  github: '/oauth/callback',
  microsoft: '/oauth/microsoft/callback',
};

/**
 * The three providers, configured, each a page that goes straight back to the callback as the
 * account `picks` names, in a popup or in the page itself.
 */
export async function mockProviders(
  page: Page,
  state: Pick<MockAccount, 'picks' | 'waits'>,
): Promise<void> {
  await page.route('**/config.json', (route) => {
    const { origin } = new URL(route.request().url());
    const client = (id: Provider): object => ({
      clientId: id,
      tenantId: 'common',
      redirectUri: origin + PATHS[id],
    });
    return route.fulfill({
      json: {
        apiUrl: 'http://api.test',
        google: client('google'),
        github: client('github'),
        microsoft: client('microsoft'),
      },
    });
  });
  const signIn = (route: Route): Promise<void> => {
    const asked = new URL(route.request().url()).searchParams;
    const back = new URL(asked.get('redirect_uri') ?? 'about:blank');
    back.searchParams.set('state', asked.get('state') ?? '');
    back.searchParams.set('code', state.picks ?? '');
    if (state.waits) {
      return route.fulfill({
        contentType: 'text/html',
        body: `<a href="${back.href.replaceAll('&', '&amp;')}">Continue</a>`,
      });
    }
    return route.fulfill({
      contentType: 'text/html',
      body: `<script>${state.picks === null ? 'close()' : `location.replace(${JSON.stringify(back.href)})`}</script>`,
    });
  };
  await routeEverywhere(page, 'https://accounts.google.com/**', signIn);
  await routeEverywhere(page, 'https://github.com/login/oauth/**', signIn);
  await routeEverywhere(page, 'https://login.microsoftonline.com/**/authorize**', signIn);
  await routeEverywhere(page, 'https://login.microsoftonline.com/**/token', (route) =>
    route.fulfill({
      json: { id_token: new URLSearchParams(route.request().postData() ?? '').get('code') },
      headers: { 'access-control-allow-origin': '*' },
    }),
  );
}

/** Somebody signed in, with the rules the server holds about proving who they are. */
export async function mockAccount(
  page: Page,
  start: Partial<Pick<MockAccount, 'password' | 'recent' | 'picks' | 'waits'>> & {
    links?: [Provider, string][];
  } = {},
): Promise<MockAccount> {
  const state: MockAccount = {
    password: null,
    recent: false,
    picks: null,
    waits: false,
    ...start,
    links: (start.links ?? []).map(([provider, label], index) => ({
      id: uuidOf(100 + index),
      provider,
      label,
      createdAt: '2026-12-01T00:00:00.000Z',
    })),
    took: [],
  };
  /** Counts the sessions: a change of password ends the one it is asked from and opens the next. */
  let opened = 1;
  const session = (): { access_token: string; recent_for: number } => ({
    access_token: `tok${String(opened)}`,
    recent_for: state.recent ? 900 : 0,
  });
  const proves = (proof: Proof): boolean => {
    const outside = outsideOf(proof);
    return outside
      ? state.links.some(
          (link) => link.provider === outside.provider && link.label === outside.label,
        )
      : state.password !== null && proof.password === state.password;
  };
  /** Runs `take` for a session recent enough, and otherwise asks as the server does. */
  const sensitive = async (route: Route, take: () => Promise<void>): Promise<void> => {
    if (route.request().headers().authorization !== `Bearer ${session().access_token}`) {
      return answer(401, { message: 'session over' })(route);
    }
    if (state.recent) {
      return take();
    }
    const providers = [...new Set(state.links.map((link) => link.provider))];
    return answer(403, {
      code: 'REAUTHENTICATION_REQUIRED',
      methods: state.password === null ? providers : ['password', ...providers],
    })(route);
  };
  /** The two routes that take the password in the request in place of a recent session. */
  const withPassword = async (
    route: Route,
    password: string | undefined,
    name: string,
    take: () => void,
  ): Promise<void> => {
    if (password !== undefined && password !== state.password) {
      return answer(401, { message: 'wrong' })(route);
    }
    const done = async (): Promise<void> => {
      take();
      state.took.push(name);
      await route.fulfill({ json: session() });
    };
    return password === undefined ? sensitive(route, done) : done();
  };

  await mockProviders(page, state);
  await mockSignedIn(page, { username: 'lena' });
  await page.route('**/auth/refresh', (route) => route.fulfill({ json: session() }));
  await page.route('**/auth/logout', answer(200, { success: true }));
  await page.route(
    '**/auth/password-policy',
    answer(200, { minLength: 8, minCharacterClasses: 2 }),
  );
  await page.route('**/auth/reauthenticate', async (route) => {
    const { proof } = route.request().postDataJSON() as { proof: Proof };
    if (!proves(proof)) {
      return answer(403, { code: 'PROOF_REFUSED' })(route);
    }
    state.recent = true;
    return route.fulfill({ status: 201, json: session() });
  });
  await page.route('**/auth/password', (route) => {
    const body = route.request().postDataJSON() as {
      currentPassword?: string;
      newPassword: string;
    };
    return withPassword(route, body.currentPassword, 'password', () => {
      state.password = body.newPassword;
      state.recent = true;
      opened += 1;
    });
  });
  await page.route('**/users/me', (route) => {
    if (route.request().method() !== 'DELETE') {
      return route.fulfill({
        json: {
          friendCode: '7K3QW9ZB',
          sessionJoinPolicy: 'ANYONE',
          hasPassword: state.password !== null,
          emailNotifications: true,
        },
      });
    }
    const body = route.request().postDataJSON() as { password?: string };
    return withPassword(route, body.password, 'account deleted', () => undefined);
  });
  return state;
}
