import type { Locator, Page } from '@playwright/test';

import { editorUrl, mockEditor } from './editor-mocks';
import { expect, test } from './fixtures';

/** The code each widget of the doubled page runs: it says which one heard the key. */
const KEYED = (name: string): string =>
  `function _init()\n  print("${name} ready")\nend\n\n` +
  `function _update()\n  if input.pressed("a") then print("${name} heard") end\nend\n\n` +
  `function _draw()\n  gfx.clear(1)\nend\n`;

/**
 * The CODE page with two examples where it has one, both keyed, so a page of several can be
 * tried: the built index is fetched and the second added beside the first.
 */
async function twoExamples(page: Page): Promise<void> {
  await page.route('**/docs/index.json', async (route) => {
    const response = await route.fetch();
    const index = (await response.json()) as {
      pages: { slug: string; html: string; examples: Record<string, unknown>[] }[];
    };
    const code = index.pages.find((entry) => entry.slug === 'editors/code');
    if (code?.examples[0]) {
      const first = code.examples[0];
      code.html = code.html.replace(
        '<div class="mini-editor" data-example="0"></div>',
        '<div class="mini-editor" data-example="0"></div><p>Between.</p>' +
          '<div class="mini-editor" data-example="1"></div>',
      );
      code.examples = [
        { ...first, lua: KEYED('first') },
        { ...first, lua: KEYED('second') },
      ];
    }
    await route.fulfill({ response, json: index });
  });
}

const output = (widget: Locator): Locator => widget.locator('nc-console-lines');

/** A widget comes once its place is scrolled to: the words just before it, brought to the top. */
async function scrollTo(page: Page, before: string): Promise<Locator> {
  await page
    .getByText(before)
    .first()
    .evaluate((el) => {
      el.scrollIntoView();
    });
  const widget = page.locator('nc-mini-editor').first();
  await expect(widget).toBeVisible();
  return widget;
}

/** Replaces the whole code of a widget's CODE tab, as a reader selecting it all would. */
async function typeCode(page: Page, widget: Locator, code: string): Promise<void> {
  await widget.locator('.cm-content').click();
  await page.keyboard.press('ControlOrMeta+A');
  await page.keyboard.insertText(code);
}

test.describe('an example on a page', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/auth/refresh', (route) =>
      route.fulfill({ status: 401, json: { message: 'no' } }),
    );
  });

  test('runs once scrolled to, follows an edit, and Reset puts it back', async ({ page }) => {
    await page.goto('/learn/editors/code');
    const widget = await scrollTo(page, 'how many rings it drew');
    await expect(output(widget)).toContainText('drawing 6 rings');

    await widget.locator('.cm-line', { hasText: 'local rings = 6' }).click();
    await page.keyboard.press('End');
    await page.keyboard.press('Backspace');
    await page.keyboard.type('3');
    await expect(output(widget)).toContainText('drawing 3 rings');

    await widget.getByRole('button', { name: 'Reset' }).click();
    await expect(widget.locator('.cm-line', { hasText: 'local rings = 6' })).toBeVisible();
    await expect(output(widget)).toContainText('drawing 6 rings');
    await expect(output(widget)).not.toContainText('drawing 3 rings');
  });

  test('a click hands the game the pointer, and it is given back when the game leaves the screen', async ({
    page,
  }) => {
    await page.goto('/learn/api/input');
    const widget = await scrollTo(page, 'stays where the pointer was taken');
    await typeCode(
      page,
      widget,
      [
        'local held = false',
        'function _init() print("ready") end',
        'function _update()',
        '  if input.mouse_down() and not input.mouse_captured() then input.capture_mouse() end',
        '  if input.mouse_captured() ~= held then',
        '    held = input.mouse_captured()',
        '    print(held and "captured" or "free")',
        '  end',
        '  local dx = input.get_mouse_delta()',
        '  if held and dx > 0 then print("moved right") end',
        'end',
      ].join('\n'),
    );
    const screen = widget.locator('nc-game-screen canvas');
    const locked = (): Promise<boolean> =>
      page.evaluate(() => document.pointerLockElement?.tagName === 'CANVAS');

    await expect(output(widget)).toContainText('ready');
    await screen.click();
    await expect(output(widget)).toContainText('captured');
    expect(await locked()).toBe(true);
    // Under the lock Chromium gives the moves Playwright makes no movement, so the browser's own
    // event is sent: the movement a mouse would report.
    await screen.dispatchEvent('pointermove', { movementX: 40, movementY: 0, bubbles: true });
    await expect(output(widget)).toContainText('moved right');

    // What Escape does: the browser ends the lock, and the game sees it.
    await page.evaluate(() => {
      document.exitPointerLock();
    });
    await expect(output(widget)).toContainText('free');

    await screen.click();
    await expect.poll(locked).toBe(true);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
    });
    await expect.poll(locked).toBe(false);
  });

  test('shows the last line of its console, and the page stays where it is', async ({ page }) => {
    await page.goto('/learn/editors/code');
    const widget = await scrollTo(page, 'how many rings it drew');
    await expect(output(widget)).toContainText('drawing 6 rings');
    await widget.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+A');
    const at = await page.evaluate(() => window.scrollY);
    await page.keyboard.insertText(
      [
        'local n = 0',
        'function _update()',
        '  n = n + 1',
        '  sys.warn("no sound effect " .. n .. ", so nothing at all is played for this one line")',
        '  if n == 60 then input.heldi("left") end',
        'end',
      ].join('\n'),
    );
    await expect(output(widget).getByText('Game halted')).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(at);
  });

  test('opens on the tab its page names', async ({ page }) => {
    await page.goto('/learn/editors/sound');
    const widget = await scrollTo(page, 'plays sound effect 0 when you click');
    await expect(widget.getByRole('tab', { name: 'Sound' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(widget.getByRole('application', { name: 'Piano roll' })).toBeVisible();
    await expect(widget.getByRole('tab', { name: 'Code' })).toBeVisible();
  });

  test('T opens the palette beside the keyboard cursor, and Escape puts the colour back', async ({
    page,
  }) => {
    await page.goto('/learn/editors/art');
    const widget = await scrollTo(page, 'The ghost below is four cells');
    const canvas = widget.getByRole('application', { name: 'Sprite canvas' });
    const chosen = widget.locator('nc-swatch-picker').last().locator('[aria-pressed="true"]');
    const before = await chosen.getAttribute('aria-label');
    await canvas.focus();
    await page.keyboard.press('t');
    const palette = widget.getByRole('group', { name: 'Pick a colour' });
    await expect(palette).toBeVisible();
    await page.keyboard.press('ArrowRight');
    await expect(chosen).not.toHaveAttribute('aria-label', before ?? '');
    await page.keyboard.press('Escape');
    await expect(palette).toHaveCount(0);
    await expect(canvas).toBeFocused();
    await expect(chosen).toHaveAttribute('aria-label', before ?? '');
  });

  test('two on a page: each hears only its own keys and keeps its own code', async ({ page }) => {
    await twoExamples(page);
    await page.setViewportSize({ width: 1440, height: 2400 });
    await page.goto('/learn/editors/code');
    await scrollTo(page, 'Between.');
    const [first, second] = [
      page.locator('nc-mini-editor').first(),
      page.locator('nc-mini-editor').nth(1),
    ];
    await second.scrollIntoViewIfNeeded();
    await expect(output(first)).toContainText('first ready');
    await expect(output(second)).toContainText('second ready');

    // Held until heard: a press shorter than a step is one the game never reads.
    await second.locator('nc-game-screen canvas').click();
    await page.keyboard.down('x');
    await expect(output(second)).toContainText('second heard');
    await page.keyboard.up('x');
    await expect(output(first)).not.toContainText('heard');

    await first.locator('nc-game-screen canvas').click();
    await page.keyboard.down('x');
    await expect(output(first)).toContainText('first heard');
    await page.keyboard.up('x');

    await typeCode(page, first, 'function _init() print("first changed") end\n');
    await expect(output(first)).toContainText('first changed');
    await first.getByRole('button', { name: 'Reset' }).click();
    await expect(output(first)).toContainText('first ready');
    await expect(output(second)).toContainText('second heard');
    await expect(second.locator('.cm-content')).toContainText('print("second ready")');
  });
});

test('the editor’s reference shows an example as its code and runs no second game', async ({
  page,
}) => {
  await mockEditor(page);
  await page.setViewportSize({ width: 1920, height: 1030 });
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.keyboard.press('F1');
  const pane = page.locator('nc-doc-pane');
  await pane.getByPlaceholder('Search', { exact: true }).fill('how many rings it drew');
  await pane.getByRole('option').first().click();
  await expect(pane.locator('#try-it')).toBeVisible();
  await expect(pane.locator('.doc-code', { hasText: 'local rings = 6' })).toBeVisible();
  // Where it runs is a tab of its own: the pane would only open the same page again.
  const learn = pane.getByRole('link', { name: 'its page in Learn' });
  await expect(learn).toHaveAttribute('href', '/learn/editors/code');
  await expect(learn).toHaveAttribute('target', '_blank');
  const [tab] = await Promise.all([page.context().waitForEvent('page'), learn.click()]);
  await expect(tab).toHaveURL(/\/learn\/editors\/code$/);
  await expect(pane.locator('#try-it')).toBeVisible();
  await expect(pane.locator('nc-mini-editor')).toHaveCount(0);
  await expect(page.locator('nc-game-screen')).toHaveCount(1);
});

test.describe('a multiplayer tutorial', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/auth/refresh', (route) =>
      route.fulfill({ status: 401, json: { message: 'no' } }),
    );
  });

  test('runs its game as two players in one session, and a click hands a screen the keyboard', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/learn/tutorials/pong');
    await page
      .getByText('watch the second player')
      .first()
      .evaluate((el) => {
        el.scrollIntoView();
      });
    const widget = page.locator('nc-mini-net-editor');
    await expect(widget).toBeVisible();
    // The page presses H on the first screen and J on the second, as the tutorial asks.
    await expect(widget.getByText('Host', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(widget.getByText('Joined', { exact: true })).toBeVisible({ timeout: 10_000 });
    await expect(widget.locator('nc-console-lines')).toContainText('Player 2 joined');
    await expect(output(widget).locator('.line').last()).toBeInViewport({ ratio: 1 });

    const second = widget.locator('nc-mini-seat').nth(1);
    await second.locator('canvas').click();
    await expect(second.getByText('Has the keyboard')).toBeAttached();

    await widget.getByRole('tab', { name: 'Net' }).click();
    await expect(widget.getByRole('rowheader', { name: 'ball.x' })).toBeVisible();
    await expect(widget.getByText('On the line')).toBeVisible();
  });

  test('marks each line with its player, and shows the halt without moving the page', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto('/learn/tutorials/pong');
    await page
      .getByText('watch the second player')
      .first()
      .evaluate((el) => {
        el.scrollIntoView();
      });
    const widget = page.locator('nc-mini-net-editor');
    await expect(output(widget)).toContainText('Player 2 joined', { timeout: 15_000 });
    await widget.locator('.cm-content').click();
    await page.keyboard.press('ControlOrMeta+A');
    const at = await page.evaluate(() => window.scrollY);
    await page.keyboard.insertText(
      [
        'local n = 0',
        'function _update()',
        '  n = n + 1',
        '  sys.warn("no sound effect " .. n)',
        '  if n == 60 then input.heldi("left") end',
        'end',
      ].join('\n'),
    );
    const halted = output(widget).locator('.line', { hasText: 'Game halted' });
    await expect(halted).toHaveText([/^P1 .*Game halted$/, /^P2 .*Game halted$/]);
    await expect(halted.last()).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => window.scrollY)).toBe(at);
  });
});

test('the editor’s reference shows a multiplayer tutorial’s example as its code, with no screen', async ({
  page,
}) => {
  await mockEditor(page);
  await page.setViewportSize({ width: 1920, height: 1030 });
  await page.goto(editorUrl('code'));
  await expect(page.getByRole('tab', { name: 'main', exact: true })).toBeVisible();
  await page.keyboard.press('F1');
  const pane = page.locator('nc-doc-pane');
  await pane.getByPlaceholder('Search', { exact: true }).fill('watch the second player');
  await pane.getByRole('option').first().click();
  await expect(pane.getByRole('link', { name: 'its page in Learn' })).toHaveAttribute(
    'href',
    '/learn/tutorials/pong',
  );
  await expect(pane.locator('nc-mini-net-editor')).toHaveCount(0);
  await expect(page.locator('nc-game-screen')).toHaveCount(1);
});
