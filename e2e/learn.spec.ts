import { expect, test } from './fixtures';

test.describe('learn', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/auth/refresh', (route) =>
      route.fulfill({ status: 401, json: { message: 'no' } }),
    );
    await page.route('**/projects/releases/paginated**', (route) =>
      route.fulfill({ json: { projects: [], total: 0, page: 1, limit: 48 } }),
    );
  });

  test('renders the built documentation with the tree', async ({ page }) => {
    await page.goto('/learn');
    await expect(page.getByRole('heading', { name: 'Naucto Game Engine' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Learn' })).toContainText('API reference');
  });

  test('shows API cards and resolves references', async ({ page }) => {
    await page.goto('/learn/api/gfx');
    await expect(page.locator('#gfx\\.draw_sprite')).toBeVisible();
    await expect(page).toHaveTitle('Rendering — Naucto');
    await expect(
      page.locator('#gfx\\.draw_sprite').getByRole('button', { name: 'gfx.draw_region' }),
    ).toBeVisible();
  });

  /**
   * The tree opens the page being read: a page of cards lists its functions, a page of prose its
   * sections, and either is one click from the place itself.
   */
  test('the tree unfolds the open page into its functions or its sections', async ({ page }) => {
    await page.goto('/learn/api/gfx');
    const tree = page.getByRole('navigation', { name: 'Learn' });
    const clear = tree.getByRole('link', { name: 'clear', exact: true });
    await expect(clear).toBeVisible();
    await clear.click();
    await expect(page).toHaveURL(/#gfx\.clear$/);
    // A navigation that only moves the fragment puts the route's title back: the page names it again.
    await expect(page).toHaveTitle('Rendering — Naucto');
    await expect(clear).toHaveAttribute('aria-current', 'location');
    await expect(page.locator('#gfx\\.clear')).toBeInViewport();
    // Another page folds this one back up and unfolds its own sections.
    await tree.getByRole('link', { name: 'Build Multiplayer Pong' }).click();
    await expect(clear).toBeHidden();
    await expect(tree.getByRole('link', { name: 'Step 1: Four states' })).toBeVisible();
  });

  /** A row of the tree is a link to where it leads, followed from the keyboard as from a click. */
  test('the tree is made of links that lead where they say', async ({ page }) => {
    await page.goto('/learn/tutorials/first-game');
    const tree = page.getByRole('navigation', { name: 'Learn' });
    const step = tree.getByRole('link', { name: /^Step 3/ });
    await expect(step).toHaveAttribute(
      'href',
      '/learn/tutorials/first-game#step-3-walk-into-walls',
    );
    await step.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/learn\/tutorials\/first-game#step-3-walk-into-walls$/);
    await expect(page.locator('#step-3-walk-into-walls')).toBeInViewport();
    await expect(step).toHaveAttribute('aria-current', 'location');

    const pong = tree.getByRole('link', { name: 'Build Multiplayer Pong' });
    await expect(pong).toHaveAttribute('href', '/learn/tutorials/pong');
    await pong.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/learn\/tutorials\/pong$/);
    await expect(pong).toHaveAttribute('aria-current', 'page');
  });

  test('a tutorial counts its steps and offers its finished game', async ({ page }) => {
    await page.goto('/learn/tutorials/pong');
    const steps = page.locator('h2[data-step]');
    await expect(steps).toHaveCount(6);
    await expect(steps.first()).toHaveAttribute('data-steps', '6');
    await expect(page.getByRole('button', { name: 'Copy to new game' })).toBeVisible();
  });

  test('asks a reader with no account to sign in before copying a tutorial', async ({ page }) => {
    await page.goto('/learn/tutorials/pong');
    await page.getByRole('button', { name: 'Copy to new game' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.getByRole('heading', { name: 'Sign in' })).toBeVisible();
    await expect(page).toHaveURL(/\/learn\/tutorials\/pong/);
  });

  test('searches functions', async ({ page }) => {
    await page.goto('/learn');
    await page.getByPlaceholder('Search', { exact: true }).fill('play_sfx');
    await expect(page.getByRole('option').first()).toContainText('sound.play_sfx');
  });

  test('ranks a name over a mention, and lands a page hit on its section', async ({ page }) => {
    await page.goto('/learn');
    const search = page.getByPlaceholder('Search', { exact: true });
    await search.fill('camera');
    await expect(page.getByRole('option').first()).toContainText('gfx.camera');

    await search.fill('heavier one every eight');
    const hit = page.getByRole('option').first();
    await expect(hit).toContainText('MAP');
    await expect(hit).toContainText('Grid and Flags');
    await hit.click();
    await expect(page).toHaveURL(/\/learn\/editors\/map#grid-and-flags$/);
    await expect(page.locator('#grid-and-flags')).toBeInViewport();
  });

  test('the tree unfolds the sub-sections of the section being read, and keeps its folds', async ({
    page,
  }) => {
    await page.goto('/learn/tutorials/platformer#draw-the-seven-sprites');
    const tree = page.getByRole('navigation', { name: 'Learn' });
    await expect(tree.getByRole('link', { name: 'Draw the seven sprites' })).toBeVisible();
    await expect(tree.getByRole('link', { name: 'Input', exact: true })).toHaveCount(0);

    await tree.getByRole('button', { name: 'API reference' }).click();
    await expect(tree.getByRole('link', { name: 'Rendering', exact: true })).toBeHidden();
    await page.reload();
    await expect(tree.getByRole('link', { name: 'Build a Platformer Game' })).toBeVisible();
    await expect(tree.getByRole('link', { name: 'Rendering', exact: true })).toBeHidden();
  });

  /**
   * Ctrl-K belongs to the docs search and the slash key to the top bar. The command palette
   * answers the same key everywhere else, and must stay shut here.
   */
  test('Ctrl-K focuses the docs search, and "/" still focuses the top bar', async ({ page }) => {
    await page.goto('/learn');
    const docs = page.getByPlaceholder('Search', { exact: true });
    const global = page.getByPlaceholder('Search games, people, tags…');
    await expect(docs).toBeVisible();

    await page.keyboard.press('Control+k');
    await expect(docs).toBeFocused();
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await docs.blur();
    await page.keyboard.press('/');
    await expect(global).toBeFocused();
  });

  /**
   * The reading position stays at the top of the article once its heading has scrolled away: a
   * tutorial counts its step and steps on from there, a page of cards names the function.
   */
  test('a bar at the top names the step being read, and steps on', async ({ page }) => {
    await page.goto('/learn/tutorials/first-game');
    const bar = page.getByTestId('doc-anchor');
    const step3 = page.locator('#step-3-walk-into-walls');
    await expect(step3).toBeVisible();
    await step3.evaluate((el) => {
      el.scrollIntoView({ block: 'start' });
    });
    await expect(bar).toContainText('Step 3 of 5');
    await expect(bar).toContainText('Walk into walls');

    await bar.getByRole('button', { name: 'Next step' }).click();
    await expect(page.locator('h2[data-step="4"]')).toBeInViewport();
    await expect(bar).toContainText('Step 4 of 5');
    await expect(page).toHaveURL(/#step-4-/);
  });

  test('the bar names the function card being read', async ({ page }) => {
    await page.goto('/learn/api/gfx');
    await expect(page.getByText('On this page')).toHaveCount(0);
    const card = page.locator('#gfx\\.set_color');
    await expect(card).toBeVisible();
    await card.evaluate((el) => {
      el.scrollIntoView({ block: 'start' });
    });
    await expect(page.getByTestId('doc-anchor')).toContainText('gfx.set_color');
  });

  test('the index scrolls on its own and never outgrows the viewport', async ({ page }) => {
    await page.goto('/learn/reference/glossary');
    const aside = page.locator('aside', { has: page.getByRole('navigation', { name: 'Learn' }) });
    await expect(aside).toBeVisible();
    expect(await aside.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto');
    const box = await aside.boundingBox();
    const viewport = page.viewportSize();
    expect(box?.height ?? Infinity).toBeLessThanOrEqual(viewport?.height ?? 0);
  });

  test('renders box art as a diagram, not a code block', async ({ page }) => {
    await page.goto('/learn/concepts/game-loop');
    await expect(page.locator('figure.doc-diagram svg')).toBeVisible();
    // and the heading that names a function keeps its inline code, at heading size
    const init = page.getByRole('heading', { name: '_init()' });
    await expect(init).toBeVisible();
    await expect(init.locator('code')).toBeVisible();
    expect(
      await init.evaluate((el) => parseFloat(getComputedStyle(el.querySelector('code')).fontSize)),
    ).toBeGreaterThan(13);
  });

  test('is titled by the absence of the article, or of the whole docs', async ({ page }) => {
    await page.goto('/learn/no-such-page');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('No such page');
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');

    await page.route('**/docs/index.json', (route) => route.fulfill({ status: 500, body: '' }));
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('The docs are not built');
  });
});
