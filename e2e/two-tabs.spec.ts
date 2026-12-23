import type { BrowserContext, Page } from '@playwright/test';

import { expect, test } from './fixtures';
import { answer, mockSignedIn } from './mocks/session';

/**
 * Tabs of one browser on a refresh cookie that works once, each request taking `ms`. The first is
 * never answered when `stuck`. Answers what the server said, in order.
 */
async function openTabs(
  context: BrowserContext,
  first: Page,
  { count, ms, stuck = false }: { count: number; ms: number; stuck?: boolean },
): Promise<{ tabs: Page[]; answers: number[] }> {
  // The browser's cookie and the server's: one works once, and its successor is the answer's.
  let cookie = 1;
  let current = 1;
  let holds = stuck;
  const answers: number[] = [];
  const tabs = [first];
  while (tabs.length < count) {
    tabs.push(await context.newPage());
  }
  for (const tab of tabs) {
    await mockSignedIn(tab);
    await tab.route('**/auth/refresh', async (route) => {
      if (holds) {
        holds = false;
        return;
      }
      const sent = cookie;
      await new Promise((resolve) => setTimeout(resolve, ms));
      const taken = sent === current;
      if (taken) {
        current += 1;
        cookie = current;
      }
      answers.push(taken ? 201 : 401);
      await answer(
        taken ? 201 : 401,
        taken ? { access_token: `tok${String(current)}` } : {},
      )(route);
    });
  }
  const asked = first.waitForRequest('**/auth/refresh');
  await first.goto('/settings/account', { waitUntil: 'commit' });
  if (stuck) {
    await asked;
  }
  await Promise.all(
    tabs.slice(1).map((tab) => tab.goto('/settings/account', { waitUntil: 'commit' })),
  );
  return { tabs, answers };
}

async function expectSignedIn(tabs: readonly Page[]): Promise<void> {
  for (const tab of tabs) {
    await expect(tab.getByRole('heading', { name: 'Settings' })).toBeVisible({ timeout: 45_000 });
    await expect(tab).toHaveURL(/\/settings\/account$/);
  }
}

test('six tabs that renew at the same moment all stay signed in', async ({ page, context }) => {
  test.slow();
  const { tabs, answers } = await openTabs(context, page, { count: 6, ms: 3000 });

  await expectSignedIn(tabs);
  expect(answers).toEqual([201, 201, 201, 201, 201, 201]);
});

test('a tab that is never answered keeps none signed out, itself included', async ({
  page,
  context,
}) => {
  test.slow();
  const { tabs } = await openTabs(context, page, { count: 3, ms: 500, stuck: true });

  await expectSignedIn(tabs);
});
