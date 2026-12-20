import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { uuidOf } from '../packages/api-client/testing';
import { expect, test } from './fixtures';
import { FEED, mockHub } from './mocks/hub';
import { mockSignedIn } from './mocks/session';

/** Any address of YouTube's, whose frame and pictures the landing may only ask for on Play. */
const YOUTUBE = /youtube|ytimg|googlevideo/;

const CLIP = readFileSync(new URL('./mocks/clip.webm', import.meta.url));

/** The hub features its games each with a clip of its own, served as `found` says. */
async function mockClips(page: Page, found = true): Promise<void> {
  await page.route('**/e2e/clip-*.webm', (route) =>
    found
      ? route.fulfill({ body: CLIP, contentType: 'video/webm' })
      : route.fulfill({ status: 404, body: '' }),
  );
  await mockHub(page, {
    feed: {
      ...FEED,
      hero: FEED.hero.map((entry, i) => ({
        ...entry,
        game: { ...entry.game, clipUrl: `/e2e/clip-${String(i + 1)}.webm` },
      })),
    },
  });
}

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
    await expect(featured.getByRole('button', { name: 'Pause the carousel' })).toBeVisible();
    await expect(featured.getByRole('status')).toContainText('1 of 4: Orbit Run');
    // The landing puts the platform forward: no game is told beside the pitch.
    await expect(page.locator('#start')).not.toContainText('New and rising');

    // A pointer on the carousel holds its turn.
    await featured.hover();
    // The disk behind shows only its edge beside the one in front.
    const behind = featured.getByRole('button', { name: /^Neon Drift, .*, show$/ });
    const box = await behind.boundingBox();
    await behind.click({ position: { x: (box?.width ?? 0) - 12, y: (box?.height ?? 0) / 2 } });
    await expect(featured.getByRole('status')).toContainText('2 of 4: Neon Drift');
    await featured.getByRole('button', { name: /^Neon Drift, .*, play$/ }).click();
    await expect(page).toHaveURL(new RegExp(`/play/${uuidOf(2)}$`));
  });

  test('the disk in front shows its Play under the pointer and under the keyboard', async ({
    page,
  }) => {
    await mockHub(page);
    await page.goto('/');

    const featured = page.getByRole('region', { name: 'Featured games' });
    await featured.getByRole('button', { name: 'Pause the carousel' }).click();
    const front = featured.getByRole('button', { name: /^Orbit Run, .*, play$/ });
    const action = front.locator('.action');
    await expect(action).toHaveCSS('opacity', '0');
    await front.hover();
    await expect(action).toHaveCSS('opacity', '1');
    await page.mouse.move(2, 2);
    await expect(action).toHaveCSS('opacity', '0');

    await page.getByRole('link', { name: 'Watch the tour' }).focus();
    await page.keyboard.press('Tab');
    await expect(front).toBeFocused();
    await expect(action).toHaveCSS('opacity', '1');
    // The arrows move the fan, and the focus with the disk in front.
    await page.keyboard.press('ArrowRight');
    const next = featured.getByRole('button', { name: /^Neon Drift, .*, play$/ });
    await expect(next).toBeFocused();
    await expect(next.locator('.action')).toHaveCSS('opacity', '1');
  });

  test('labels its icon buttons on hover', async ({ page }) => {
    await mockClips(page);
    await page.goto('/');

    const featured = page.getByRole('region', { name: 'Featured games' });
    await featured.getByRole('button', { name: 'Pause the clip' }).hover();
    await expect(page.getByRole('tooltip')).toHaveText('Pause the clip');
    await featured.getByRole('button', { name: 'Pause the carousel' }).hover();
    await expect(page.getByRole('tooltip')).toHaveText('Pause the carousel');
  });

  test('turns when the clip in front ends, and loads only the next clip ahead', async ({
    page,
  }) => {
    await mockClips(page);
    await page.goto('/');

    const featured = page.getByRole('region', { name: 'Featured games' });
    const fill = featured.locator('[role="tablist"] [aria-selected="true"] span').first();
    const clips = (): Promise<string[]> =>
      featured
        .locator('nc-hero-clip video')
        .evaluateAll((videos: HTMLVideoElement[]) => videos.map((video) => video.src));
    // Held by the pointer, the clip starts over rather than ending.
    await featured.hover();
    await expect
      .poll(clips)
      .toEqual([
        expect.stringContaining('/e2e/clip-1.webm'),
        expect.stringContaining('/e2e/clip-2.webm'),
      ]);
    await expect(featured.locator('nc-hero-clip video[data-game]')).toHaveAttribute('loop');

    await page.mouse.move(2, 2);
    await expect(featured.getByRole('status')).toContainText('2 of 4: Neon Drift');
    await expect.poll(clips).toContainEqual(expect.stringContaining('/e2e/clip-3.webm'));
    // Nothing holds the carousel any more: its dot waits for the clip rather than for the clock.
    await expect
      .poll(() => fill.evaluate((element) => element.getAnimations()[0]?.playState))
      .toBe('paused');
  });

  test('turns on its own time past a clip that cannot be played', async ({ page }) => {
    await mockClips(page, false);
    await page.goto('/');
    await page.mouse.move(2, 2);

    const featured = page.getByRole('region', { name: 'Featured games' });
    const fill = featured.locator('[role="tablist"] [aria-selected="true"] span').first();
    await expect
      .poll(() => fill.evaluate((element) => element.getAnimations()[0]?.playState))
      .toBe('running');
    await expect(featured.getByRole('button', { name: 'Pause the clip' })).toHaveCount(0);
  });

  test('loads no clip where motion stays still, until its Play is pressed', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('naucto.reduce-motion', 'true');
    });
    await mockClips(page);
    await page.goto('/');

    const featured = page.getByRole('region', { name: 'Featured games' });
    const clip = featured.locator('nc-hero-clip video');
    await expect(featured.getByRole('status')).toContainText('1 of 4: Orbit Run');
    await expect(clip).toHaveCount(0);
    await featured.getByRole('button', { name: 'Play the clip' }).click();
    await expect(clip).toHaveCount(1);
    await expect(clip).toHaveAttribute('src', /\/e2e\/clip-1\.webm$/);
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

  test('the sky drifts behind the page as it scrolls, and stays still where motion is to', async ({
    page,
  }) => {
    const sky = page.locator('.stars');
    const drift = (): Promise<string> =>
      sky.evaluate((stars) => getComputedStyle(stars).maskPosition);
    await mockHub(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const atTop = await drift();

    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, 900);
    await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
    await expect.poll(drift).not.toBe(atTop);
    const [far, near] = (await drift())
      .split(',')
      .map((field) => Number.parseFloat(field.trim().split(' ')[1] ?? '0'));
    expect(far).toBeLessThan(0);
    expect(near).toBeLessThan(far ?? 0);
    expect(Math.abs(far ?? 0) % 3).toBe(0);

    const staysStill = async (): Promise<void> => {
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const still = await drift();
      await page.mouse.wheel(0, 900);
      await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
      expect(await drift()).toBe(still);
    };
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await staysStill();
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.addInitScript(() => {
      localStorage.setItem('naucto.reduce-motion', 'true');
    });
    await staysStill();
  });

  test('scrolling settles on a section, and the end of the page on the footer', async ({
    page,
  }) => {
    await mockHub(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const topOf = (id: string): Promise<number> =>
      page.evaluate(
        (section) =>
          Math.round(document.getElementById(section)?.getBoundingClientRect().top ?? NaN),
        id,
      );

    await page.mouse.move(600, 400);
    await page.mouse.wheel(0, 650);
    await expect.poll(() => topOf('create')).toBeCloseTo(0, 0);

    await page.keyboard.press('End');
    await expect(page.getByRole('contentinfo')).toBeInViewport();
    await page.keyboard.press('Home');
    await expect(page.getByRole('banner')).toBeInViewport();
  });

  test('a footer taller than a short window still scrolls to its last link', async ({ page }) => {
    await page.setViewportSize({ width: 683, height: 330 });
    await mockHub(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    const footer = page.getByRole('contentinfo');
    const security = footer.getByRole('link', { name: 'Security' });

    await page.keyboard.press('End');
    await footer.getByRole('button', { name: 'Legal' }).click();
    await expect(security).toBeVisible();
    await page.keyboard.press('End');
    await expect(security).toBeInViewport();

    await page.keyboard.press('Home');
    await expect(page.getByRole('banner')).toBeInViewport();
    await footer.getByRole('link', { name: 'Privacy' }).focus();
    await page.keyboard.press('Tab');
    await expect(security).toBeFocused();
    await expect(security).toBeInViewport();
  });

  test('a card of the team shows the photo under the pointer and under the keyboard', async ({
    page,
  }) => {
    await mockHub(page);
    await page.goto('/');
    const card = page.locator('#team').getByRole('link', { name: /Alexis/ });
    await card.scrollIntoViewIfNeeded();
    const drawing = card.locator('nc-team-portrait img').nth(1);
    await expect(drawing).toHaveAttribute('src', /^blob:/);
    await expect(drawing).toHaveCSS('opacity', '1');

    await card.hover();
    await expect(drawing).toHaveCSS('opacity', '0');
    await page.mouse.move(0, 0);
    await expect(drawing).toHaveCSS('opacity', '1');

    await card.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(card).toBeFocused();
    await expect(drawing).toHaveCSS('opacity', '0');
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

  test('Try it out plays its example once in view, follows an edit, and Reset gives it back', async ({
    page,
  }) => {
    await mockHub(page);
    await page.goto('/');
    const section = page.locator('#try');
    await expect(section.locator('nc-mini-editor')).toHaveCount(0);

    await page.locator('nc-landing-page nav').getByRole('link', { name: 'Try it' }).click();
    await expect(section).toBeFocused();
    const output = section.locator('nc-console-lines');
    await expect(output).toContainText('sparks: 12');
    await expect(section.getByRole('button', { name: 'Pause' })).toBeVisible();

    const sparks = section.locator('.cm-line', { hasText: 'local sparks' });
    await sparks.click();
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('3');
    await expect(output).toContainText('sparks: 3');

    await section.getByRole('button', { name: 'Reset' }).click();
    await expect(sparks).toHaveText('local sparks = 12');
    await expect(output).toContainText('sparks: 12');
    await expect(output).not.toContainText('sparks: 3');
  });

  for (const width of [390, 1440]) {
    test(`Try it out holds the widget's height before it loads, at ${String(width)} px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await mockHub(page);
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const section = page.locator('#try');
      const held = await section.locator('> div[aria-hidden] > div').boundingBox();

      await section.scrollIntoViewIfNeeded();
      const widget = section.locator('nc-mini-editor');
      await expect(widget).toBeVisible();
      expect((await widget.boundingBox())?.height).toBeCloseTo(held?.height ?? 0, 0);
    });
  }

  test('Try it out types in its code by itself, and stops for good when the visitor touches it', async ({
    page,
  }) => {
    await mockHub(page);
    await page.goto('/');
    const section = page.locator('#try');
    await section.scrollIntoViewIfNeeded();

    const sparks = section.locator('.cm-line', { hasText: 'local sparks' });
    await expect(sparks).toHaveText('local sparks = 24', { timeout: 10_000 });
    await expect(section.locator('nc-console-lines')).toContainText('sparks: 24');

    await section.locator('.cm-content').click();
    const code = await section.locator('.cm-content').textContent();
    await page.waitForTimeout(4000);
    expect(await section.locator('.cm-content').textContent()).toBe(code);
  });

  /**
   * The widget runs on past the window's bottom, so the room a tooltip has is the part of the
   * editor in view: a completion on a line near the window's edge opens above it.
   */
  test('Try it out keeps a completion in the window when the editor runs past it', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('naucto.reduce-motion', 'true');
    });
    await mockHub(page);
    await page.goto('/');
    const section = page.locator('#try');
    await section.scrollIntoViewIfNeeded();
    const speed = section.locator('.cm-line', { hasText: 'local speed' });
    await expect(speed).toBeVisible();
    // The line a few pixels above the window's bottom, the editor's own bottom below it. The page
    // snaps to its sections, which would put the window back on one; a reader who stops between
    // two is what is reproduced here.
    await speed.evaluate((line) => {
      const root = line.ownerDocument.documentElement;
      root.style.scrollSnapType = 'none';
      window.scrollBy({
        top: line.getBoundingClientRect().bottom - (window.innerHeight - 8),
        behavior: 'instant',
      });
    });
    const editor = await section.locator('nc-code-editor').boundingBox();
    const height = page.viewportSize()?.height ?? 0;
    expect((editor?.y ?? 0) + (editor?.height ?? 0)).toBeGreaterThan(height);

    await speed.click();
    await page.keyboard.press('End');
    await page.keyboard.type(' gf');
    const list = page.locator('.cm-tooltip-autocomplete');
    await expect(list.getByRole('option')).toHaveCount(1);
    // Parked at -10000px until CodeMirror's measure pass places it.
    await expect.poll(async () => (await list.boundingBox())?.y ?? -1).toBeGreaterThanOrEqual(0);
    const box = await list.boundingBox();
    expect(box).not.toBeNull();
    if (!box) {
      return;
    }
    expect(box.y + box.height).toBeLessThanOrEqual(height);
    const hit = await list.evaluate(
      (el, centre) => {
        const top = el.ownerDocument.elementFromPoint(centre.x, centre.y);
        return top !== null && el.contains(top);
      },
      { x: box.x + box.width / 2, y: box.y + box.height / 2 },
    );
    expect(hit).toBe(true);
  });

  test('Try it out neither plays nor types where the app is asked for less motion', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem('naucto.reduce-motion', 'true');
    });
    await mockHub(page);
    await page.goto('/');
    const section = page.locator('#try');
    await section.scrollIntoViewIfNeeded();

    const play = section.locator('nc-game-screen').getByRole('button', { name: 'Play' }).first();
    await expect(play).toBeVisible();
    await page.waitForTimeout(4000);
    await expect(section.locator('.cm-line', { hasText: 'local sparks' })).toHaveText(
      'local sparks = 12',
    );
    await play.click();
    await expect(section.locator('nc-console-lines')).toContainText('sparks: 12');
  });

  test('a signed-in reader goes on to the hub', async ({ page }) => {
    await mockSignedIn(page);
    await mockHub(page);
    await page.goto('/');

    await expect(page).toHaveURL(/\/hub$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Build and play' })).toHaveCount(0);
  });
});
