import type { Page } from '@playwright/test';

import { uuidOf } from '../packages/api-client/testing';
import { mockSignedIn } from './mocks/session';

/** The one project every editor spec opens, and the one history endpoint for each of its ids. */
export const PROJECT_ID = uuidOf(7);

export type EditorTab = 'game' | 'code' | 'art' | 'map' | 'sound' | 'net';

/** `/edit/<PROJECT_ID>/<tab>`, so a spec names the tab and never the id. */
export const editorUrl = (tab: EditorTab): string => `/edit/${PROJECT_ID}/${tab}`;

/** Where a new game's code and assets wait in the session storage for the editor of project 7. */
export const SEED_KEY = `naucto.seed.${PROJECT_ID}`;

/** A glob for one of project 7's own endpoints, e.g. `projectRoute('checkpoints/*')`. */
export const projectRoute = (path = ''): string =>
  `**/projects/${PROJECT_ID}${path ? `/${path}` : ''}`;

const HOST_ID = uuidOf(1);
const COLLABORATOR_ID = uuidOf(4);
const MODERATOR_ID = uuidOf(9);

const project = {
  id: PROJECT_ID,
  name: 'Platformer',
  shortDesc: 'A tiny run-and-jump built as a tutorial.',
  longDesc: 'Move the moon with the arrow keys or a gamepad.',
  tags: ['action', 'adventure'],
  iconUrl: null,
  coverUrl: null,
  clipUrl: null as string | null,
  disk: null as Record<string, string> | null,
  status: 'IN_PROGRESS',
  monetization: 'NONE',
  price: null,
  userId: HOST_ID,
  createdAt: '',
  updatedAt: '',
  publishedAt: null,
  viewCount: 0,
  uniquePlayers: 0,
  likes: 0,
  forkCount: 4,
  forkedFromId: uuidOf(3),
  collaborators: [
    { id: HOST_ID, username: 'alexis' },
    { id: COLLABORATOR_ID, username: 'priax' },
  ],
  creator: { id: HOST_ID, username: 'alexis' },
};

/** One saved state, as the versions/checkpoints endpoints list it. */
interface HistoryEntry {
  name: string;
  date: string;
}

/**
 * Mocks enough of the API for the editor to open project 7 — as its host unless `hostId` names
 * someone else, in which case user 1 is a collaborator in a room somebody else hosts. The server's
 * cap on versions, autosaves and named ones together, is `maxVersions`, and the stored size it
 * publishes a game up to is `maxContentBytes`, the server's 4 MiB unless a test is about it. The game
 * opens empty unless `content` is a saved document, which is what a capture for the docs wants,
 * and is called `name` in the header, which a capture of a tutorial's game sets to the page's title.
 * `versions`/`checkpoints` seed the two histories the versions popover reads, and `onSave` runs on
 * every write of the content — a spec that needs to overwrite or track an endpoint of its own still can,
 * by routing it after this call. Answers the project as the routes hold it: a spec that stores a
 * clip or a disk writes it there, and the next read of the project says so. With `staff`, the one
 * signed in is a moderator who does not collaborate on the game: the project refuses them, the
 * moderation preview answers with its last save, and any write they send about a project or a
 * work session is counted by `onWrite`.
 */
export async function mockEditor(
  page: Page,
  {
    hostId = HOST_ID,
    maxVersions = 24,
    maxContentBytes = 4 * 1024 * 1024,
    theme = 'dark',
    content = Buffer.alloc(0),
    name = project.name,
    versions = [],
    checkpoints = [],
    onSave,
    staff = false,
    onWrite,
  }: {
    hostId?: string;
    maxVersions?: number;
    maxContentBytes?: number;
    theme?: 'dark' | 'light';
    content?: Buffer;
    name?: string;
    versions?: HistoryEntry[];
    checkpoints?: HistoryEntry[];
    onSave?: () => void;
    staff?: boolean;
    onWrite?: (request: string) => void;
  } = {},
): Promise<typeof project> {
  await page.addInitScript((value) => {
    localStorage.setItem('naucto.theme', value);
  }, theme);
  await mockSignedIn(
    page,
    staff
      ? { id: MODERATOR_ID, username: 'modo', role: 'Moderator' }
      : { id: HOST_ID, username: 'alexis' },
  );
  await page.route('**/notifications/webrtc-offer', (route) =>
    route.fulfill({ json: { data: { signaling: ['ws://127.0.0.1:9'] } } }),
  );
  await page.route(`**/work-sessions/join/${PROJECT_ID}`, (route) =>
    route.fulfill({
      json: {
        roomId: `room-${PROJECT_ID}`,
        hostId,
        webrtcOffer: {
          signaling: ['ws://127.0.0.1:9'],
          maxConns: 10,
          peerOpts: { config: { iceServers: [] } },
        },
      },
    }),
  );
  await page.route(`**/work-sessions/leave/${PROJECT_ID}`, (route) =>
    route.fulfill({ status: 204, body: '' }),
  );
  await page.route(projectRoute('content'), (route) => {
    if (route.request().method() === 'PATCH') {
      onSave?.();
      return route.fulfill({ json: { id: PROJECT_ID } });
    }
    return route.fulfill({ status: 200, body: content, contentType: 'application/octet-stream' });
  });
  await page.route(projectRoute('image'), (route) => route.fulfill({ status: 204, body: '' }));
  await page.route(projectRoute('versions'), (route) => route.fulfill({ json: { versions } }));
  await page.route(projectRoute('checkpoints'), (route) =>
    route.fulfill({ json: { checkpoints } }),
  );
  await page.route('**/projects/limits', (route) =>
    route.fulfill({ json: { maxContentBytes, maxBlobBytes: 16 * 1024 * 1024, maxVersions } }),
  );
  await page.route(`**/users/public/${COLLABORATOR_ID}/profile`, (route) =>
    route.fulfill({
      json: { data: { id: COLLABORATOR_ID, username: 'priax', profileImageUrl: '/img/logo.svg' } },
    }),
  );
  // What a save or a refresh reads back is what the last write left, as on the real server.
  const stored = { ...project, name };
  await page.route(projectRoute(), (route) => {
    if (route.request().method() === 'PUT') {
      Object.assign(stored, route.request().postDataJSON());
      return route.fulfill({ json: stored });
    }
    // Only this read says whom the reader blocked among those who work on it.
    return route.fulfill({ json: { ...stored, blockedMembers: [] } });
  });
  if (staff) {
    // Routed last, so they answer before the routes above: the server lets a moderator read any
    // game through the preview and nothing else of it.
    await page.route(/\/(projects|work-sessions)\//, (route) => {
      const request = route.request();
      if (request.method() !== 'GET') {
        onWrite?.(`${request.method()} ${new URL(request.url()).pathname}`);
      }
      return route.fallback();
    });
    await page.route(projectRoute('**'), (route) =>
      route.fulfill({ status: 403, json: { message: 'Forbidden' } }),
    );
    await page.route(projectRoute(), (route) =>
      route.fulfill({ status: 403, json: { message: 'Forbidden' } }),
    );
    await page.route(`**/moderation/projects/${PROJECT_ID}/preview`, (route) =>
      route.fulfill({ json: { ...stored, hasRelease: false } }),
    );
    await page.route(`**/moderation/projects/${PROJECT_ID}/preview/content**`, (route) =>
      content.length
        ? route.fulfill({ status: 200, body: content, contentType: 'application/octet-stream' })
        : route.fulfill({ status: 204, body: '' }),
    );
  }
  return stored;
}
