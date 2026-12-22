import type { Locator, Page } from '@playwright/test';

import { editorUrl, mockEditor, SEED_KEY } from '../editor-mocks';
import { expect, test } from '../fixtures';
import { boxOf, takesThumbAboveHelp } from './helpers';

const LONG_LINES = Array.from(
  { length: 120 },
  (_, i) =>
    `wall_${String(i)} = { x = 8, y = 120, w = 8, h = 8, solid = true, name = "wall number ${String(i)}, on the left of the door, by the stairs, under the lamp, behind the crate, next to the well" }`,
).join('\n');

const helpTab = (page: Page): Locator => page.getByRole('button', { name: 'Help (F1)' });
const pane = (page: Page): Locator => page.locator('nc-doc-pane');

async function openCode(page: Page, code?: string): Promise<void> {
  if (code) {
    await page.addInitScript(
      ([key, seed]) => {
        sessionStorage.setItem(key, seed);
      },
      [SEED_KEY, JSON.stringify({ name: 'Walls', code })] as const,
    );
  }
  await page.goto(editorUrl('code'));
  await expect(page.locator('.cm-content')).toBeVisible();
  await expect(helpTab(page)).toBeVisible();
}

// A real scrollbar, which takes room in the code, and not the one Playwright hides.
test.use({
  viewport: { width: 1440, height: 900 },
  launchOptions: { ignoreDefaultArgs: ['--hide-scrollbars'] },
});

test.beforeEach(async ({ page }) => {
  await mockEditor(page);
});

for (const width of [1280, 1440, 1680]) {
  test(`the Help tab is a square stuck to the line at ${String(width)} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 720 : 900 });
    await openCode(page, LONG_LINES);

    const region = await boxOf(page.locator('nc-panel-region'));
    const closed = await boxOf(helpTab(page));
    // 45 px and the 3 px of the line it stops at.
    expect(closed).toMatchObject({ width: 45, height: 48 });
    expect(closed.x + closed.width).toBe(region.x);
    expect(Math.abs(closed.y + 24 - (region.y + region.height / 2))).toBeLessThanOrEqual(1);

    await expect(helpTab(page)).toHaveAttribute('aria-pressed', 'false');
    await helpTab(page).click();
    await expect(helpTab(page)).toHaveAttribute('aria-pressed', 'true');
    await expect(pane(page)).toBeVisible();
    await expect(pane(page).getByText('Help', { exact: true })).toBeVisible();
    const opened = await boxOf(page.locator('nc-panel-region'));
    const lit = await boxOf(helpTab(page));
    expect(lit).toMatchObject({ width: 48, height: 48 });
    expect(lit.x + lit.width).toBe(opened.x + 3);

    await helpTab(page).click();
    await expect(pane(page)).toHaveCount(0);
  });
}

test('the Help tab names itself and its key on hover', async ({ page }) => {
  await openCode(page);
  await helpTab(page).hover();
  await expect(page.getByRole('tooltip')).toHaveText('Help (F1)');
});

test('F1 opens and closes, and moves an open pane to another function', async ({ page }) => {
  await openCode(page, 'gfx.clear(0)\ngfx.print("hi", 1, 1, 7)\nplayer = 1');
  const card = (name: string): Locator =>
    pane(page).locator('.api-sig-name').filter({ hasText: name });

  await page
    .locator('.cm-line')
    .first()
    .click({ position: { x: 40, y: 8 } });
  await page.keyboard.press('F1');
  await expect(card('gfx.clear')).toBeVisible();
  await page.keyboard.press('F1');
  await expect(pane(page)).toHaveCount(0);

  await page.keyboard.press('F1');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('F1');
  await expect(card('gfx.print')).toBeVisible();

  // A name of the game's own has no card to move to.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('F1');
  await expect(pane(page)).toHaveCount(0);
});

test('F1 closes the pane from inside it, and leaves the keyboard in the workspace', async ({
  page,
}) => {
  await openCode(page, 'gfx.clear(0)');
  await helpTab(page).click();
  await pane(page).getByPlaceholder('Search', { exact: true }).click();
  await page.keyboard.press('F1');
  await expect(pane(page)).toHaveCount(0);
  await expect(page.locator('section[tabindex="-1"]')).toBeFocused();
});

test('F1 stays with the game while it plays', async ({ page }) => {
  await openCode(page);
  await page.getByRole('button', { name: 'Play' }).first().click();
  const canvas = page
    .locator('nc-console-column')
    .getByRole('application', { name: /Game screen/ });
  await canvas.click();
  await expect(canvas).toBeFocused();
  await page.keyboard.press('F1');
  await expect(pane(page)).toHaveCount(0);

  await page.locator('.cm-content').click();
  await page.keyboard.press('F1');
  await expect(pane(page)).toBeVisible();
});

test('the caret never goes under the Help tab', async ({ page }) => {
  await openCode(page, LONG_LINES);
  const tab = await boxOf(helpTab(page));
  const middle = tab.y + tab.height / 2;
  const code = await boxOf(page.locator('.cm-scroller'));
  // On the line the tab stands over, then letter by letter from the start to the end.
  await page.mouse.click(code.x + 120, middle);
  await page.keyboard.press('Home');
  const caret = page.locator('.cm-cursor-primary');
  const right = async (): Promise<number> => {
    const box = await boxOf(caret);
    expect(Math.abs(box.y + box.height / 2 - middle)).toBeLessThan(24);
    return box.x + box.width;
  };
  for (let i = 0; i < 150; i++) {
    await page.keyboard.press('ArrowRight');
    if (i % 10 === 0) {
      expect(await right()).toBeLessThanOrEqual(tab.x);
    }
  }
  await page.keyboard.press('End');
  await expect.poll(right).toBeLessThanOrEqual(tab.x);
});

test('the code still scrolls by its scrollbar, past the Help tab, and by the wheel over it', async ({
  page,
}) => {
  await openCode(page, LONG_LINES);
  const scroller = page.locator('.cm-scroller');
  const top = (): Promise<number> => scroller.evaluate((el) => el.scrollTop);
  const bar = await scroller.evaluate((el) => (el as HTMLElement).offsetWidth - el.clientWidth);
  expect(bar).toBeGreaterThan(0);
  const code = await boxOf(scroller);
  const x = code.x + code.width - bar / 2;

  // From above the tab to well under it, in one drag.
  await page.mouse.move(x, code.y + 40);
  await page.mouse.down();
  await page.mouse.move(x, code.y + code.height - 60, { steps: 12 });
  await page.mouse.up();
  await expect.poll(top).toBeGreaterThan(1000);

  await scroller.evaluate((el) => {
    el.scrollTop = 0;
  });
  await helpTab(page).hover();
  await page.mouse.wheel(0, 300);
  await expect.poll(top).toBeGreaterThan(100);
});

test('a selection dragged near the right edge does not scroll the code away', async ({ page }) => {
  await openCode(page, LONG_LINES);
  const scroller = page.locator('.cm-scroller');
  const code = await boxOf(scroller);
  const y = code.y + 60;
  // Short of the scrollbar, where the last words in view are.
  const edge = code.x + code.width - 15 - 30;
  await page.mouse.move(edge - 80, y);
  await page.mouse.down();
  await page.mouse.move(edge, y, { steps: 8 });
  await page.waitForTimeout(500);
  await page.mouse.up();
  expect(await scroller.evaluate((el) => el.scrollLeft)).toBe(0);
});

test('a match found at the end of a long line is brought clear of the Help tab', async ({
  page,
}) => {
  await openCode(page, LONG_LINES);
  await page.locator('.cm-content').click();
  await page.keyboard.press('Control+f');
  await page.locator('nc-search-bar').getByRole('textbox', { name: 'Find' }).fill('well');
  await page.keyboard.press('Enter');
  const match = page.locator('.cm-searchMatch-selected').first();
  await expect(match).toBeVisible();
  const tab = await boxOf(helpTab(page));
  await expect
    .poll(async () => {
      const box = await boxOf(match);
      return box.x + box.width;
    })
    .toBeLessThanOrEqual(tab.x);
});

test('the thumb of a very long file is never lost under the Help tab', async ({ page }) => {
  await openCode(page, Array.from({ length: 4000 }, (_, i) => `-- line ${String(i)}`).join('\n'));
  await takesThumbAboveHelp(page, page.locator('.cm-scroller'));
});

for (const width of [1440, 1680]) {
  test(`Ctrl+K opens Help with the caret in its search at ${String(width)} px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await openCode(page, 'player = 1');
    const code = page.locator('.cm-content');
    const search = pane(page).getByPlaceholder('Search', { exact: true });
    await code.click();
    await page.keyboard.press('Control+k');
    await expect(search).toBeFocused();
    await page.keyboard.type('camera');
    await expect(search).toHaveValue('camera');
    await expect(code).toHaveText('player = 1');

    // Asked for once: opened again from its tab, Help leaves the keyboard where it is.
    await helpTab(page).click();
    await expect(pane(page)).toHaveCount(0);
    await helpTab(page).click();
    await expect(search).toBeVisible();
    await expect(helpTab(page)).toBeFocused();
  });
}
