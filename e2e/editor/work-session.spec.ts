import type { WebSocketRoute } from '@playwright/test';

import { uuidOf } from '../../packages/api-client/testing';
import { editorUrl, mockEditor, PROJECT_ID } from '../editor-mocks';
import { expect, test } from '../fixtures';
import { answer } from '../mocks/session';

test('a collaborator removed while the editor is open loses it at once', async ({ page }) => {
  let removed = false;
  let signaling: WebSocketRoute | null = null;
  let saves = 0;
  await mockEditor(page, { hostId: uuidOf(4), onSave: () => saves++ });
  await page.route(`**/work-sessions/join/${PROJECT_ID}`, (route) =>
    removed
      ? answer(403, { message: 'No access to this project' })(route)
      : answer(201, {
          roomId: 'e2e-room',
          hostId: uuidOf(4),
          webrtcOffer: {
            signaling: ['ws://localhost/e2e-collab-socket'],
            maxConns: 10,
            peerOpts: { config: { iceServers: [] } },
          },
        })(route),
  );
  await page.routeWebSocket(/e2e-collab-socket/, (socket) => {
    signaling = socket;
  });
  await page.goto(editorUrl('code'));
  const code = page.locator('.cm-content').first();
  await expect(code).toBeVisible();
  await expect.poll(() => signaling).not.toBeNull();
  await code.click();
  await page.keyboard.type('-- mine');

  // What the server does on a removal: it refuses the account, then closes the room's signaling.
  removed = true;
  await (signaling as WebSocketRoute | null)?.close();

  await expect(page.getByRole('heading', { name: 'This project would not open' })).toBeVisible();
  await expect(page.getByText('No access to this project')).toBeVisible();
  await expect(code).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Share' })).toHaveCount(0);
  expect(saves).toBe(0);
});
