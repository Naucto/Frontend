import { expect, test } from './fixtures';
import { FEED, mockHub } from './mocks/hub';
import { mockSignedIn } from './mocks/session';

test.describe('landing page', () => {
  // Nothing garbled or half arrived stands between a locator and the text it waits for.
  test.use({ reducedMotion: 'reduce' });

  test('a visitor lands on the pitch, the featured games and the ways in', async ({ page }) => {
    await mockHub(page);
    await page.goto('/');

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Build and play');
    await expect(page.getByRole('link', { name: 'Play Orbit Run' })).toHaveAttribute(
      'href',
      `/play/${String(FEED.hero[0]?.game.id)}`,
    );
    await page.getByRole('button', { name: 'Next game' }).click();
    await expect(page.getByRole('link', { name: 'Play Neon Drift' })).toBeVisible();

    await page.getByRole('link', { name: 'Browse the hub' }).first().click();
    await expect(page).toHaveURL(/\/hub$/);
  });

  test('a signed-in reader is sent to the hub', async ({ page }) => {
    await mockSignedIn(page);
    await mockHub(page);
    await page.goto('/');

    await expect(page).toHaveURL(/\/hub$/);
  });

  test('making a game asks a visitor to sign in first, and remembers where to', async ({
    page,
  }) => {
    await mockHub(page);
    await page.goto('/');

    await page.getByRole('link', { name: 'Make a game' }).first().click();
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fgames%2Fnew$/);
  });

  test('a hub that does not answer leaves the page standing, and can be asked again', async ({
    page,
  }) => {
    await page.goto('/');

    const failed = page.getByRole('alert').filter({ hasText: 'Could not load the hub' });
    await expect(failed).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Try it out' })).toBeVisible();

    await mockHub(page);
    await failed.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('link', { name: 'Play Orbit Run' })).toBeVisible();
  });

  test('the program follows the values typed into it', async ({ page }) => {
    await mockHub(page);
    await page.goto('/');

    const screen = page.getByRole('img', { name: /What the program draws/ });
    await screen.scrollIntoViewIfNeeded();
    const before = await screen.screenshot();
    const balls = page.getByRole('textbox', { name: 'balls' });
    await balls.fill('40');
    await balls.press('Enter');
    await expect(balls).toHaveValue('40');
    await page.getByRole('button', { name: 'Colour 7' }).click();
    await expect(page.getByRole('textbox', { name: 'color' })).toHaveValue('7');
    expect((await screen.screenshot()).equals(before)).toBe(false);
  });

  test('the tour asks nothing of its host before it is played', async ({ page }) => {
    await mockHub(page);
    const asked: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('youtube')) {
        asked.push(request.url());
      }
    });
    await page.goto('/');

    const play = page.getByRole('button', { name: 'Play the tour of Naucto' });
    await play.scrollIntoViewIfNeeded();
    expect(asked).toEqual([]);
    await play.click();
    await expect(page.locator('iframe[title="A tour of Naucto"]')).toHaveAttribute(
      'src',
      /^https:\/\/www\.youtube-nocookie\.com\/embed\//,
    );
  });

  test('the side navigation leads to a section and says which one is in view', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await mockHub(page);
    await page.goto('/');

    const sections = page.getByRole('navigation', { name: 'Sections of this page' });
    await expect(sections.getByRole('link', { name: 'Start' })).toHaveAttribute(
      'aria-current',
      'location',
    );
    await sections.getByRole('link', { name: 'Team' }).click();
    await expect(page.getByRole('heading', { name: 'The team' })).toBeInViewport();
    await expect(sections.getByRole('link', { name: 'Team' })).toHaveAttribute(
      'aria-current',
      'location',
    );
  });
});
