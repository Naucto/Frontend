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
  /** What signing in with an account nobody linked meets: an address already here, or a new one. */
  meets: 'account' | 'nobody';
  /** The account behind the step, proven but not to be signed in to yet, or not to be linked. */
  standing: 'good' | 'unconfirmed' | 'suspended';
  /** The step was left open past the life of its token. */
  expired: boolean;
  /** Outside accounts that open another Naucto account. */
  elsewhere: string[];
  /** The provider's page waits for a press on its Continue instead of going straight back. */
  waits: boolean;
  /** What the server answers a deletion of the project it would otherwise take. */
  deletion: number;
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

const ADDRESS = 'lena.marchand@gmail.com';

/**
 * One account and the rules the server holds about signing in to it and proving who one is, seen
 * by its owner, signed in unless said otherwise.
 */
export async function mockAccount(
  page: Page,
  start: Partial<Omit<MockAccount, 'links' | 'took'>> & {
    links?: [Provider, string][];
    signedIn?: boolean;
  } = {},
): Promise<MockAccount> {
  const state: MockAccount = {
    password: null,
    recent: false,
    picks: null,
    meets: 'account',
    standing: 'good',
    expired: false,
    elsewhere: [],
    deletion: 204,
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
  const methods = (): string[] => {
    const providers = [...new Set(state.links.map((link) => link.provider))];
    return state.password === null ? providers : ['password', ...providers];
  };
  /** Runs `take` for a session recent enough, and otherwise asks as the server does. */
  const sensitive = async (route: Route, take: () => Promise<void>): Promise<void> => {
    if (route.request().headers().authorization !== `Bearer ${session().access_token}`) {
      return answer(401, { message: 'session over' })(route);
    }
    if (state.recent) {
      return take();
    }
    return answer(403, { code: 'REAUTHENTICATION_REQUIRED', methods: methods() })(route);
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
  await page.route('**/auth/refresh', (route) =>
    start.signedIn === false
      ? answer(401, { message: 'no session' })(route)
      : route.fulfill({ json: session() }),
  );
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
  const signsIn = async (route: Route, outside: Proof): Promise<void> => {
    if (proves(outside)) {
      return route.fulfill({ status: 201, json: session() });
    }
    return state.meets === 'nobody'
      ? answer(403, { code: 'EMAIL_NOT_VERIFIED', email: ADDRESS, mailed: true })(route)
      : answer(409, {
          code: 'ACCOUNT_LINK_REQUIRED',
          provider: outsideOf(outside)?.provider,
          email: ADDRESS,
          methods: methods(),
          pendingLink: JSON.stringify(outside),
        })(route);
  };
  await routeEverywhere(page, '**/auth/google/code', (route) =>
    signsIn(route, { google: route.request().postDataJSON() as { code: string } }),
  );
  await routeEverywhere(page, '**/auth/github', (route) =>
    signsIn(route, { github: route.request().postDataJSON() as { code: string } }),
  );
  await routeEverywhere(page, '**/auth/microsoft', (route) =>
    signsIn(route, { microsoft: route.request().postDataJSON() as { token: string } }),
  );
  await page.route('**/auth/pending-link', async (route) => {
    const body = route.request().postDataJSON() as { pendingLink: string; proof: Proof };
    if (state.expired) {
      return answer(410, { code: 'PENDING_LINK_EXPIRED' })(route);
    }
    if (!proves(body.proof)) {
      return answer(403, { code: 'PROOF_REFUSED' })(route);
    }
    if (state.standing === 'unconfirmed') {
      return answer(403, { code: 'EMAIL_NOT_VERIFIED', email: ADDRESS, mailed: false })(route);
    }
    if (state.standing === 'suspended') {
      return answer(403, { code: 'ACCOUNT_SUSPENDED', until: null })(route);
    }
    const outside = outsideOf(JSON.parse(body.pendingLink) as Proof);
    if (!outside) {
      return answer(410, { code: 'PENDING_LINK_EXPIRED' })(route);
    }
    state.links.push({ id: uuidOf(200), ...outside, createdAt: '2026-12-23T00:00:00.000Z' });
    state.took.push(`linked ${outside.provider}`);
    state.recent = true;
    return route.fulfill({ status: 201, json: session() });
  });
  await page.route('**/auth/links', (route) => {
    if (route.request().method() === 'GET') {
      const ways = state.links.length + (state.password === null ? 0 : 1);
      return route.fulfill({
        json: { hasPassword: state.password !== null, canUnlink: ways > 1, links: state.links },
      });
    }
    const outside = outsideOf(route.request().postDataJSON() as Proof);
    return sensitive(route, async () => {
      if (!outside || state.elsewhere.includes(outside.label)) {
        return answer(409, { code: 'LINKED_ELSEWHERE' })(route);
      }
      const link = {
        id: uuidOf(300 + state.links.length),
        ...outside,
        createdAt: '2026-12-23T00:00:00.000Z',
      };
      state.links.push(link);
      state.took.push(`linked ${outside.label}`);
      return route.fulfill({ status: 201, json: link });
    });
  });
  await page.route('**/auth/links/*', (route) =>
    sensitive(route, () => {
      const id = new URL(route.request().url()).pathname.split('/').pop();
      state.took.push(`unlinked ${state.links.find((link) => link.id === id)?.label ?? ''}`);
      state.links = state.links.filter((link) => link.id !== id);
      return route.fulfill({ status: 204 });
    }),
  );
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
  await page.route('**/users/profile', (route) => {
    if (route.request().method() !== 'PATCH') {
      return route.fallback();
    }
    const { username } = route.request().postDataJSON() as { username?: string };
    const done = (): Promise<void> => {
      state.took.push(`profile ${username ?? ''}`);
      return route.fulfill({ json: {} });
    };
    return username === undefined ? done() : sensitive(route, done);
  });
  await page.route('**/ai/device/*/approve', (route) =>
    sensitive(route, () => {
      state.took.push('assistant connected');
      return route.fulfill({ status: 204 });
    }),
  );
  await page.route('**/projects/*', (route) =>
    route.request().method() === 'DELETE'
      ? sensitive(route, () => {
          if (state.deletion === 204) {
            state.took.push('project deleted');
          }
          return route.fulfill({ status: state.deletion });
        })
      : route.fallback(),
  );
  return state;
}
