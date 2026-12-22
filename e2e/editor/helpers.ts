import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';

import { SCREEN_WIDTH } from '../../packages/engine/src/game/keys';

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A locator's box, or a thrown error — every drag below needs real geometry to work from. */
export async function boxOf(locator: Locator): Promise<Box> {
  const box = await locator.boundingBox();
  if (!box) {
    throw new Error('not laid out');
  }
  return box;
}

/**
 * A pointer drag from one point of `box` to another, both given as an offset from its corner.
 * Mirrors the editor's own gesture: move, press, move in steps, release.
 */
export async function drag(
  page: Page,
  box: Box,
  from: { x: number; y: number },
  to: { x: number; y: number },
  { steps = 6, button = 'left' }: { steps?: number; button?: 'left' | 'middle' | 'right' } = {},
): Promise<void> {
  await page.mouse.move(box.x + from.x, box.y + from.y);
  await page.mouse.down({ button });
  await page.mouse.move(box.x + to.x, box.y + to.y, { steps });
  await page.mouse.up({ button });
}

/**
 * The middle button drags the view by exactly the pointer's own distance, on both surfaces
 * that scroll: pixel for pixel, with nothing snapped to a cell or a tile on the way.
 */
export async function pansByHand(page: Page, well: Locator): Promise<void> {
  // Zoomed in until there is room to move both ways, then put somewhere in the middle: a zoom
  // lands the view wherever it keeps its centre, which is nowhere a delta can be read from.
  const room = (): Promise<number> =>
    well.evaluate((el) =>
      Math.min(el.scrollWidth - el.clientWidth, el.scrollHeight - el.clientHeight),
    );
  for (let i = 0; i < 8 && (await room()) < 400; i++) {
    await page.getByRole('button', { name: 'Zoom in' }).click();
  }
  expect(await room()).toBeGreaterThanOrEqual(400);
  // After the frame the zoom lays the view out in, which is when it writes its own offsets.
  await page.evaluate(
    () =>
      new Promise((done) => {
        requestAnimationFrame(() => requestAnimationFrame(done));
      }),
  );
  await well.evaluate((el) => {
    el.scrollLeft = 200;
    el.scrollTop = 150;
  });
  await expect.poll(() => well.evaluate((el) => el.scrollLeft)).toBe(200);
  const box = await boxOf(well);
  const centre = { x: box.width / 2, y: box.height / 2 };
  await drag(page, box, centre, { x: centre.x - 120, y: centre.y - 80 }, { button: 'middle' });
  await expect.poll(() => well.evaluate((el) => el.scrollLeft)).toBe(320);
  await expect.poll(() => well.evaluate((el) => el.scrollTop)).toBe(230);
}

/**
 * The RGB of a rectangle of the last presented frame, re-presented through the engine because the
 * canvas buffer is not kept past compositing.
 */
export async function screenPixels(
  page: Page,
  x: number,
  y: number,
  width: number,
  height: number,
): Promise<number[]> {
  return page.evaluate(
    (rect: { x: number; y: number; w: number; h: number; screenWidth: number }) => {
      const screen = document.querySelector('nc-game-screen');
      if (!screen) {
        throw new Error('no game screen');
      }
      const { ng } = window as unknown as { ng: { getComponent(el: Element): unknown } };
      const view = ng.getComponent(screen) as {
        host: { screenshot(): Uint8ClampedArray | null };
      } | null;
      const rgba = view?.host.screenshot();
      if (!rgba) {
        throw new Error('no frame');
      }
      const out: number[] = [];
      for (let j = 0; j < rect.h; j++) {
        for (let i = 0; i < rect.w; i++) {
          const offset = ((rect.y + j) * rect.screenWidth + rect.x + i) * 4;
          out.push(rgba[offset] ?? 0, rgba[offset + 1] ?? 0, rgba[offset + 2] ?? 0);
        }
      }
      return out;
    },
    { x, y, w: width, h: height, screenWidth: SCREEN_WIDTH },
  );
}

/** Whether the screen pixel at (x, y) is brighter than the cleared background. */
export async function lit(page: Page, x: number, y: number): Promise<boolean> {
  const [red = 0, green = 0, blue = 0] = await screenPixels(page, x, y, 1, 1);
  return red + green + blue > 120;
}

/**
 * A canvas tab's header at the window's width: the tool picked carries its name in full, the last
 * action is still inside the header, and the header is `rows` bars high, its bottom rule level with
 * the panel column's head when it is one. Squeezed, the name was cut to a letter and the paste
 * button ran out of the header.
 */
export async function expectHeaderFits(page: Page, tool: string, rows: 1 | 2): Promise<void> {
  await page.getByRole('radio', { name: tool }).click();
  const picked = page.getByRole('radio', { name: tool, checked: true });
  const name = picked.getByText(tool, { exact: true });
  await expect(name).toBeVisible();
  // The name opens over a few frames; it is read once it has.
  await expect
    .poll(() => name.evaluate((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth))
    .toBe(true);
  const header = await boxOf(page.locator('section header').first());
  const label = await boxOf(name);
  const paste = await boxOf(page.getByRole('button', { name: 'Paste' }));
  expect(label.x + label.width).toBeLessThanOrEqual(header.x + header.width);
  expect(paste.x + paste.width).toBeLessThanOrEqual(header.x + header.width);
  expect(paste.y + paste.height).toBeLessThanOrEqual(header.y + header.height);
  // A second row adds a bar less the one rule the two rows share.
  const head = await boxOf(page.locator('nc-panel-column > div > div').first());
  expect(header.y).toBe(head.y);
  expect(header.height).toBe(head.height + (rows - 1) * (head.height - 3));
}

/**
 * With the thumb of a very long file right behind the Help tab, it still shows above it and is
 * taken from there. A press on the bar itself would send the view up instead of down.
 */
export async function takesThumbAboveHelp(page: Page, scroller: Locator): Promise<void> {
  const top = (): Promise<number> => scroller.evaluate((el) => el.scrollTop);
  const area = await boxOf(scroller);
  const tab = await boxOf(page.getByRole('button', { name: 'Help (F1)' }));
  // The middle of a thumb travels the bar less its own length, 96 px at the least.
  const travelled = (tab.y + tab.height / 2 - area.y - 48) / (area.height - 96);
  await scroller.evaluate((el, share) => {
    el.scrollTop = (el.scrollHeight - el.clientHeight) * share;
  }, travelled);
  const before = await top();
  const from = { x: area.x + area.width - 7, y: tab.y - 10 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x, from.y + 120, { steps: 6 });
  await page.mouse.up();
  await expect.poll(top).toBeGreaterThan(before + 1000);
}
