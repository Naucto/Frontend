import { expect, test } from './fixtures';
import { answer, mockSignedIn } from './mocks/session';

test('two tabs that renew at the same moment both stay signed in', async ({ page, context }) => {
  // The browser's cookie and the server's: one works once, and its successor is the answer's.
  let cookie = 1;
  let current = 1;
  const answers: number[] = [];
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await mockSignedIn(tab);
    await tab.route('**/auth/refresh', async (route) => {
      const sent = cookie;
      // Long enough for the other tab, which boots at its own pace, to ask meanwhile if it may.
      await new Promise((resolve) => setTimeout(resolve, 2500));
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

  await Promise.all([page.goto('/settings/account'), other.goto('/settings/account')]);

  for (const tab of [page, other]) {
    await expect(tab.getByRole('heading', { name: 'Settings' })).toBeVisible({ timeout: 15_000 });
    await expect(tab).toHaveURL(/\/settings\/account$/);
  }
  expect(answers).toEqual([201, 201]);
});
