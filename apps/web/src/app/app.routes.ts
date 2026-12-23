import { type Routes } from '@angular/router';

import { authGuard, guestGuard, signedOutMatch } from './core/auth/auth.guard';
import { gameAddressGuard } from './core/ids/game-address.guard';
import { SITE_DESCRIPTION } from './core/seo/seo.service';
import { blockedInsideGuard } from './features/editor/work-session/blocked-inside.guard';

/**
 * The literal `false` in a production build, where the builder substitutes it; undefined or an
 * object otherwise. Read through `typeof`: a development bundle does not define it until Angular
 * first runs, which is after this file is evaluated.
 */
declare const ngDevMode: unknown;

/** The Learn pages say their own; this is what a page says until the docs have loaded. */
const LEARN_DESCRIPTION =
  'Learn to make games on Naucto: guided tutorials, the Lua API reference and a tour of the sprite, map, sound and code editors.';

export const routes: Routes = [
  {
    path: 'oauth',
    children: [
      {
        path: 'google/callback',
        loadComponent: () => import('./features/auth/oauth-callback/oauth-callback.page'),
        data: { provider: 'google' },
      },
      {
        path: 'callback',
        loadComponent: () => import('./features/auth/oauth-callback/oauth-callback.page'),
        data: { provider: 'github' },
      },
      {
        path: 'microsoft/callback',
        loadComponent: () => import('./features/auth/oauth-callback/oauth-callback.page'),
        data: { provider: 'microsoft' },
      },
    ],
  },
  // A game alone, for another site's iframe: no shell around it, no description, so no index.
  {
    path: 'embed/:id',
    canMatch: [gameAddressGuard],
    loadComponent: () => import('./features/game/embed.page'),
  },
  {
    path: 'edit/:id',
    canMatch: [gameAddressGuard],
    canActivate: [authGuard, blockedInsideGuard],
    loadChildren: () => import('./features/editor/editor.routes'),
    title: 'Editor — Naucto',
  },
  // Kept so that a link to one of the two staff addresses still leads to the game: the editor's
  // own address opens it for a staff member to look at.
  {
    path: 'staff/edit/:id/:tab',
    redirectTo: ({ params }) => `/edit/${String(params.id)}/${String(params.tab)}`,
  },
  { path: 'staff/edit/:id', redirectTo: ({ params }) => `/edit/${String(params.id)}` },
  { path: 'staff/play/:id', redirectTo: ({ params }) => `/edit/${String(params.id)}` },
  {
    path: '',
    loadComponent: () => import('./features/shell/app-shell.component'),
    children: [
      // The site's address shows a visitor what Naucto is; someone signed in goes on to the hub.
      {
        path: '',
        pathMatch: 'full',
        canMatch: [signedOutMatch],
        loadComponent: () => import('./features/landing/landing.page'),
        title: 'Naucto — Make and play retro games in your browser',
        data: { description: SITE_DESCRIPTION },
      },
      { path: '', redirectTo: 'hub', pathMatch: 'full' },
      {
        path: 'hub',
        loadComponent: () => import('./features/hub/hub.page'),
        title: 'Naucto — Make and play retro games in your browser',
        data: { description: SITE_DESCRIPTION },
      },
      { path: 'hub/all/:row', redirectTo: ({ params }) => `/hub?shelf=${String(params.row)}` },
      {
        path: 'play/:id',
        canMatch: [gameAddressGuard],
        loadComponent: () => import('./features/game/game.page'),
        title: 'Play — Naucto',
        data: {
          description:
            'A game made on Naucto, the fantasy console in your browser: play it, then open it to see how it is made.',
        },
      },
      {
        path: 'games',
        loadComponent: () => import('./features/games/my-games.page'),
        canActivate: [authGuard],
        title: 'My games — Naucto',
      },
      {
        path: 'games/new',
        loadComponent: () => import('./features/games/new-game.page'),
        canActivate: [authGuard],
        title: 'New game — Naucto',
      },
      {
        path: 'games/import',
        loadComponent: () => import('./features/games/import-game.page'),
        canActivate: [authGuard],
        title: 'Import a game — Naucto',
      },
      {
        path: 'collections',
        loadComponent: () => import('./features/collections/collections.page'),
        title: 'Collections — Naucto',
        data: {
          description:
            'Collections of games made on Naucto, the fantasy console in your browser, gathered by its players.',
        },
      },
      {
        path: 'collections/:id',
        loadComponent: () => import('./features/collections/collection.page'),
        title: 'Collection — Naucto',
        data: {
          description: 'A collection of games made on Naucto, the fantasy console in your browser.',
        },
      },
      {
        path: 'learn',
        loadComponent: () => import('./features/learn/learn.page'),
        title: 'Learn — Naucto',
        data: { description: LEARN_DESCRIPTION },
      },
      {
        path: 'learn/:path',
        loadComponent: () => import('./features/learn/learn.page'),
        title: 'Learn — Naucto',
        data: { description: LEARN_DESCRIPTION },
      },
      {
        path: 'learn/:a/:b',
        loadComponent: () => import('./features/learn/learn-nested.page'),
        title: 'Learn — Naucto',
        data: { description: LEARN_DESCRIPTION },
      },
      {
        path: 'friends',
        loadComponent: () => import('./features/friends/friends.page'),
        canActivate: [authGuard],
        title: 'Friends — Naucto',
      },
      {
        path: 'u/:username',
        loadComponent: () => import('./features/profile/profile.page'),
        title: 'Profile — Naucto',
        data: {
          description:
            'A Naucto player: the games they made on the fantasy console in your browser.',
        },
      },
      {
        path: 'sign-in',
        loadComponent: () => import('./features/auth/sign-in.page'),
        canActivate: [guestGuard],
        title: 'Sign in — Naucto',
      },
      {
        path: 'assistant/connect',
        loadComponent: () => import('./features/assistant/connect.page'),
        canActivate: [authGuard],
        title: 'Connect an assistant — Naucto',
      },
      {
        path: 'verify-email',
        loadComponent: () => import('./features/auth/verify-email.page'),
        title: 'Confirm your email — Naucto',
      },
      {
        path: 'reset-password',
        loadComponent: () => import('./features/auth/reset-password.page'),
        // Opened while signed in, a link someone else sent would set a password on the account
        // whose token it carries and sign this browser into it.
        canActivate: [guestGuard],
        title: 'Reset your password — Naucto',
      },
      {
        path: 'settings',
        loadComponent: () => import('./features/settings/settings.page'),
        canActivate: [authGuard],
        title: 'Settings — Naucto',
      },
      {
        path: 'settings/:tab',
        loadComponent: () => import('./features/settings/settings.page'),
        canActivate: [authGuard],
        title: 'Settings — Naucto',
      },
      // The kit's showcase is a development surface. The condition is one the bundler folds, so a
      // production build holds neither the route nor the page's chunk.
      ...(typeof ngDevMode === 'undefined' || ngDevMode
        ? [
            {
              path: 'ui-kit',
              loadComponent: () => import('./features/ui-kit/ui-kit.page'),
              title: 'Naucto — UI kit',
            },
          ]
        : []),
      {
        path: 'privacy',
        loadComponent: () => import('./features/privacy/privacy.page'),
        title: 'Privacy | Naucto',
        data: { description: 'How Naucto handles your data, and the choices you have over it.' },
      },
      {
        path: '**',
        loadComponent: () => import('./features/not-found/not-found.page'),
        title: 'Not found — Naucto',
      },
    ],
  },
];
