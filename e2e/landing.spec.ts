import { uuidOf } from '../packages/api-client/testing';
import { expect, test } from './fixtures';
import { FEED, mockHub } from './mocks/hub';
import { mockSignedIn } from './mocks/session';

/** Any address of YouTube's, whose frame and pictures the landing may only ask for on Play. */
const YOUTUBE = /youtube|ytimg|googlevideo/;

test.describe('landing', () => {
  test('a visitor finds it at the site address, with the games the hub features today', async ({
    page,
  }) => {
    await mockHub(page);
    await page.goto('/');

    await expect(page).toHaveURL(/\/$/);
    await expect(page).toHaveTitle('Naucto — Make and play retro games in your browser');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Build and play in one click.' }),
    ).toBeVisible();
    const featured = page.getByRole('region', { name: 'Featured games' });
    await expect(featured).toContainText('New and rising');
    await expect(featured.getByRole('button', { name: 'Pause the carousel' })).toBeVisible();
    await expect(featured).toContainText('Orbit Run');
    await expect(featured.getByRole('link', { name: 'Play' })).toHaveAttribute(
      'href',
      `/play/${uuidOf(1)}`,
    );

    await featured.getByRole('button', { name: 'Next game' }).click();
    await expect(featured).toContainText('Trending');
    await expect(featured).toContainText('Neon Drift');
    await expect(featured.getByRole('link', { name: 'Play' })).toHaveAttribute(
      'href',
      `/play/${uuidOf(2)}`,
    );
  });

  test('Play turns the carousel again while the focus stays on it', async ({ page }) => {
    await mockHub(page);
    await page.goto('/');

    const featured = page.getByRole('region', { name: 'Featured games' });
    const fill = featured.locator('[role="tablist"] [aria-selected="true"] span').first();
    const turning = (): Promise<string | undefined> =>
      fill.evaluate((element) => element.getAnimations()[0]?.playState);
    await expect.poll(turning).toBe('running');

    await featured.getByRole('button', { name: 'Pause the carousel' }).focus();
    await page.keyboard.press('Enter');
    await expect(featured.getByRole('button', { name: 'Play the carousel' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect.poll(turning).toBe('running');
  });

  test('holds still where the app is asked for less motion', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('naucto.reduce-motion', 'true');
    });
    await mockHub(page);
    await page.goto('/');

    const featured = page.getByRole('region', { name: 'Featured games' });
    await expect(featured).toContainText('Orbit Run');
    await expect(featured.getByRole('button', { name: 'Pause the carousel' })).toHaveCount(0);
    const create = page.locator('#create');
    await create.scrollIntoViewIfNeeded();
    await expect(create.getByRole('button', { name: 'Play the clip' })).toBeVisible();
    expect(
      await create
        .locator('video')
        .evaluateAll((videos: HTMLVideoElement[]) => videos.every((video) => video.paused)),
    ).toBe(true);
  });

  test('leaves the carousel out when the hub features nothing', async ({ page }) => {
    await mockHub(page, { feed: { ...FEED, hero: [] } });
    await page.goto('/');

    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Browse the hub' }).first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Featured games' })).toHaveCount(0);
  });

  test('asks nothing of YouTube until the video is played', async ({ page }) => {
    const youtube: string[] = [];
    page.on('request', (request) => {
      if (YOUTUBE.test(request.url())) {
        youtube.push(request.url());
      }
    });
    await mockHub(page);
    await page.goto('/');

    const watch = page.locator('#watch');
    await watch.scrollIntoViewIfNeeded();
    const poster = watch.locator('img');
    await expect(poster).toHaveAttribute('src', '/landing/introducing-naucto.jpg');
    await expect
      .poll(() => poster.evaluate((image: HTMLImageElement) => image.complete))
      .toBe(true);
    expect(youtube).toEqual([]);

    await watch.getByRole('button', { name: 'Play the video' }).click();
    await expect(watch.locator('iframe[title="Introducing Naucto"]')).toHaveAttribute(
      'src',
      'https://www.youtube-nocookie.com/embed/vcHByAKbVxU?autoplay=1&rel=0',
    );
    await expect.poll(() => youtube.length).toBeGreaterThan(0);
    expect(youtube.every((url) => url.startsWith('https://www.youtube-nocookie.com/'))).toBe(true);
  });

  test('Make a game sends a visitor through sign-in, and makes nothing yet', async ({ page }) => {
    const writes: string[] = [];
    page.on('request', (request) => {
      if (request.method() !== 'GET' && request.url().includes('/projects')) {
        writes.push(request.url());
      }
    });
    await mockHub(page);
    await page.goto('/');

    await page.locator('#create').getByRole('link', { name: 'Make a game' }).click();
    await expect(page).toHaveURL(/\/sign-in\?next=%2Fgames%2Fnew$/);
    expect(writes).toEqual([]);
  });

  test('the column of sections brings one in and hands it the focus', async ({ page }) => {
    await mockHub(page);
    await page.goto('/');

    const sections = page.getByRole('navigation', { name: 'Sections of the page' });
    await sections.getByRole('link', { name: 'Team' }).click();
    await expect(page.locator('#team')).toBeFocused();
    await expect(page.getByRole('heading', { level: 2, name: 'The team' })).toBeInViewport();
    await expect(sections.getByRole('link', { name: 'Team' })).toHaveAttribute(
      'aria-current',
      'location',
    );
  });

  test('a signed-in reader goes on to the hub', async ({ page }) => {
    await mockSignedIn(page);
    await mockHub(page);
    await page.goto('/');

    await expect(page).toHaveURL(/\/hub$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Build and play' })).toHaveCount(0);
  });
});
