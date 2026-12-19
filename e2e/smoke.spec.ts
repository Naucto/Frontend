import { expect, test } from './fixtures';

test('app boots', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle('Naucto — Make and play retro games in your browser');
  await expect(page.locator('nc-root')).toBeAttached();
});
