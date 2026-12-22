import type { Locator, Page } from '@playwright/test';
import * as Y from 'yjs';

import { EditableGame } from '../../packages/engine/src/game/EditableGame';
import { editorUrl, mockEditor } from '../editor-mocks';
import { expect, test } from '../fixtures';
import { boxOf } from './helpers';

test.use({ viewport: { width: 1440, height: 900 } });

const LONG = 'could not load the level "castle", so the game goes back to level 1';

/** One line of each severity, two warnings in a row, then a runtime error, which halts the game. */
const EACH_SEVERITY = `
function _init()
  print("door open")
  sys.warn("no sound effect 12, nothing played")
  sys.warn("no sound effect 13, nothing played")
  print("jump")
  sys.error([[${LONG}]])
end
function _update() local t = nil; t.x = 1 end`;

/** Prints `first` lines at once, then one more every `every` frames. */
const printing = (first: number, every: number): string => `
local n = 0
function _init() for i = 1, ${String(first)} do print("before " .. i) end print("ready") end
function _update()
  n = n + 1
  if n % ${String(every)} == 0 then print("tick " .. n) end
end`;

async function run(page: Page, code: string): Promise<Locator> {
  const game = new EditableGame(new Y.Doc());
  game.seedDefaults();
  const main = game.files[0]?.text;
  main?.delete(0, main.length);
  main?.insert(0, code);
  await mockEditor(page, { content: Buffer.from(Y.encodeStateAsUpdate(game.doc)) });
  await page.goto(editorUrl('code'));
  await page.getByRole('button', { name: 'Play' }).first().click();
  return page.locator('nc-console-lines');
}

const line = (output: Locator, text: string): Locator =>
  output.locator('.line', { hasText: text }).first();

/** The box of the console that scrolls. */
const view = (output: Locator): Locator => output.locator('.veil');

/** How far the end of the log is under what is shown. */
const below = (output: Locator): Promise<number> =>
  view(output).evaluate((el) => el.scrollHeight - el.clientHeight - el.scrollTop);

/**
 * Within the three lines that can be in the page before the frame that scrolls to them. A log that
 * is not followed is left further behind by each line.
 */
const atTheEnd = (output: Locator): Promise<void> =>
  expect.poll(() => below(output)).toBeLessThanOrEqual(72);

const scrolledTo = (output: Locator): Promise<number> =>
  view(output).evaluate((el) => el.scrollTop);

const ticks = (output: Locator): Promise<number> =>
  output
    .locator('.line')
    .last()
    .innerText()
    .then((text) => Number(/tick (\d+)/.exec(text)?.[1] ?? 0));

/** Waits for the game to have printed `count` more frames' worth of lines. */
async function printsOn(output: Locator, count = 40): Promise<void> {
  const from = await ticks(output);
  await expect.poll(() => ticks(output)).toBeGreaterThan(from + count);
}

async function wheel(page: Page, output: Locator, by: number): Promise<void> {
  const box = await boxOf(output);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, by);
}

test('says the severity by the ground and the edge of the whole line, with no sign before it', async ({
  page,
}) => {
  const output = await run(page, EACH_SEVERITY);
  const halted = line(output, 'Game halted');
  await expect(halted).toBeVisible();

  const log = line(output, 'door open');
  const warning = line(output, 'no sound effect 12');
  const error = line(output, 'could not load');
  await expect(log).toHaveText('door open');
  await expect(log).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(warning).toHaveCSS('border-left-style', 'dotted');
  await expect(error).toHaveCSS('border-left-style', 'solid');
  const ground = (of: Locator): Promise<string> =>
    of.evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await ground(warning)).not.toBe(await ground(error));
  expect(await ground(warning)).not.toBe(await ground(log));

  // The error wraps, and its ground runs under both rows, from one side of the console to the other.
  const [whole, all, first, second] = await Promise.all(
    [error, output, warning, line(output, 'no sound effect 13')].map(boxOf),
  );
  expect(whole?.height).toBe(48);
  expect(whole?.x).toBe(all?.x);
  expect(whole?.width).toBe(all?.width);
  // Lines of one severity touch.
  expect(second?.y).toBe((first?.y ?? 0) + (first?.height ?? 0));

  // The halt is one more line of the error's block.
  const fault = await boxOf(line(output, 'Runtime error'));
  expect((await boxOf(halted)).y).toBe(fault.y + fault.height);
  expect(await ground(halted)).toBe(await ground(error));
  await expect(halted).toHaveCSS('border-left-style', 'solid');
});

test('gives a row to an empty line, and to an empty warning', async ({ page }) => {
  const output = await run(page, 'function _init() print("one") print("") sys.warn("") end');
  await expect(output.locator('.line')).toHaveCount(3);
  for (const row of await output.locator('.line').all()) {
    expect((await boxOf(row)).height).toBe(24);
  }
});

test('names the severity to a screen reader, and leaves the name out of what is copied', async ({
  page,
}) => {
  const output = await run(page, EACH_SEVERITY);
  await expect(output).toContainText('Game halted');
  const read = await output.ariaSnapshot();
  expect(read).toContain('jump Error: could not load the level');
  expect(read).toContain('door open Warning: no sound effect 12, nothing played Warning: no sound');
  expect(read).toContain('Error: Game halted');

  const copied = await view(output).evaluate((el) => {
    const selection = getSelection();
    selection?.selectAllChildren(el);
    return selection?.toString().split('\n') ?? [];
  });
  expect(copied.slice(0, 5)).toEqual([
    'door open',
    'no sound effect 12, nothing played',
    'no sound effect 13, nothing played',
    'jump',
    LONG,
  ]);
  expect(copied.at(-1)).toBe('Game halted');
});

test('keeps the edges in forced colours, each with its own shape', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  const output = await run(page, EACH_SEVERITY);
  await expect(output).toContainText('Game halted');
  const edge = (text: string): Promise<{ seen: boolean; style: string; image: string }> =>
    line(output, text).evaluate((el) => {
      const { borderLeftColor, borderLeftStyle, borderImageSource } = getComputedStyle(el);
      const probe = document.createElement('span');
      probe.style.color = 'Canvas';
      document.body.append(probe);
      const canvas = getComputedStyle(probe).color;
      probe.remove();
      return {
        seen: borderLeftColor !== canvas && borderLeftColor !== 'rgba(0, 0, 0, 0)',
        style: borderLeftStyle,
        image: borderImageSource,
      };
    });
  expect(await edge('no sound effect 12')).toEqual({ seen: true, style: 'dotted', image: 'none' });
  expect(await edge('could not load')).toEqual({ seen: true, style: 'solid', image: 'none' });
  expect((await edge('door open')).seen).toBe(false);
});

test('follows new lines until the reader scrolls up, and again once they are back down', async ({
  page,
}) => {
  const output = await run(page, printing(300, 10));
  await expect(line(output, 'ready')).toBeInViewport();
  await printsOn(output);
  await atTheEnd(output);

  await wheel(page, output, -100);
  await expect.poll(() => below(output)).toBeGreaterThanOrEqual(100);
  const held = await scrolledTo(output);
  await printsOn(output);
  expect(await scrolledTo(output)).toBe(held);

  await wheel(page, output, 5000);
  await atTheEnd(output);
  await printsOn(output);
  await atTheEnd(output);
});

test('catches up with a game that prints every frame', async ({ page }) => {
  const output = await run(page, printing(300, 1));
  await expect(line(output, 'ready')).toBeAttached();
  await wheel(page, output, -400);
  await expect.poll(() => below(output)).toBeGreaterThan(300);
  // The end is further by each frame: what counts is to be back where the reader left it.
  await printsOn(output);
  await wheel(page, output, 400);
  await atTheEnd(output);
  await printsOn(output);
  await atTheEnd(output);

  await wheel(page, output, -400);
  await expect.poll(() => below(output)).toBeGreaterThan(300);
  await view(output).press('End');
  await atTheEnd(output);
  await printsOn(output);
  await atTheEnd(output);
});

for (const [what, stops] of [
  ['paused', false],
  ['halted', true],
] as const) {
  test(`reads every line of a ${what} game on the way down, and follows from the real end`, async ({
    page,
  }) => {
    const output = await run(
      page,
      printing(300, 1).replace('n = n + 1', `n = n + 1 ${stops ? 'if n == 240 then n() end' : ''}`),
    );
    await expect(line(output, 'ready')).toBeAttached();
    await wheel(page, output, -400);
    await expect.poll(() => below(output)).toBeGreaterThan(2000);
    if (stops) {
      await expect(output).toContainText('Game halted');
    } else {
      await page.getByRole('button', { name: 'Pause' }).first().click();
    }
    // Long enough for the log to count as quiet.
    await page.waitForTimeout(700);

    // Past the line the reader left from, then further: each move goes as far as it was asked to.
    for (const by of [600, 300]) {
      const from = await scrolledTo(output);
      await wheel(page, output, by);
      await expect.poll(() => scrolledTo(output)).toBe(from + by);
    }
    expect(await below(output)).toBeGreaterThan(500);

    await wheel(page, output, 50_000);
    await expect.poll(() => below(output)).toBeLessThanOrEqual(1);
    if (!stops) {
      await page.getByRole('button', { name: 'Play' }).first().click();
      await printsOn(output);
      await atTheEnd(output);
    }
  });
}

test('follows a game that prints every frame, past the lines the log keeps', async ({ page }) => {
  const output = await run(page, printing(1990, 1));
  await expect(line(output, 'before 1990')).toBeAttached();
  await printsOn(output);
  // The first lines have left from the top, which must not lift the view off the end.
  await expect(output.getByText('before 1', { exact: true })).toHaveCount(0);
  await atTheEnd(output);

  await wheel(page, output, -400);
  await expect.poll(() => below(output)).toBeGreaterThan(300);
  await printsOn(output);
  expect(await below(output)).toBeGreaterThan(300);

  await wheel(page, output, 400);
  await atTheEnd(output);
});

for (const [what, press] of [
  ['clearing', 'Clear'],
  ['restarting', 'Restart'],
] as const) {
  test(`${what} goes back to following`, async ({ page }) => {
    const output = await run(page, printing(300, 10));
    await expect(line(output, 'ready')).toBeInViewport();
    // The very top, where an emptied log leaves the scroll as it is and no event says so.
    await wheel(page, output, -20000);
    await expect.poll(() => scrolledTo(output)).toBe(0);
    await printsOn(output);
    expect(await scrolledTo(output)).toBe(0);

    await page.getByRole('button', { name: press, exact: true }).first().click();
    // Long enough to overflow again after a clear.
    await expect.poll(() => ticks(output), { timeout: 15_000 }).toBeGreaterThan(300);
    await atTheEnd(output);
    expect(await scrolledTo(output)).toBeGreaterThan(0);
  });
}

test('keeps the last line in view when the console gets shorter', async ({ page }) => {
  const output = await run(page, EACH_SEVERITY);
  await expect(line(output, 'Game halted')).toBeInViewport();
  await page.setViewportSize({ width: 1440, height: 560 });
  await expect.poll(() => scrolledTo(output)).toBeGreaterThan(0);
  await atTheEnd(output);
});
