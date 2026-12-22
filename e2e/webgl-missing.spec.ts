import type { Locator, Page } from '@playwright/test';

import { editorUrl, mockEditor, PROJECT_ID } from './editor-mocks';
import { expect, test } from './fixtures';
import { PLAY, release, servePreset } from './mocks/game';
import { mockHub } from './mocks/hub';
import { mockSignedIn } from './mocks/session';

/** A browser with no WebGL2 at all, as one with hardware acceleration turned off gives. */
test.use({ launchOptions: { args: ['--disable-3d-apis'] } });

const TITLE = "This browser doesn't seem to support WebGL2";
const EMBED = `/embed/${release.id}`;

/** Every word and button of the message lies within the picture, clear of what is laid over it. */
async function expectWhole(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await expect(page.locator('nc-webgl-missing').first()).toBeVisible();
  const cut = await page.locator('nc-webgl-missing').evaluateAll((notices) =>
    notices.flatMap((notice) => {
      const box = notice.getBoundingClientRect();
      const over = [
        ...(notice.closest('nc-game-screen')?.querySelectorAll('nc-logo, [ncJoined]') ?? []),
      ].map((element) => element.getBoundingClientRect());
      return [...notice.querySelectorAll('h2, h3, p, a, button')]
        .filter((element) => {
          const word = element.getBoundingClientRect();
          return (
            word.width > 0 &&
            (word.top < box.top ||
              word.bottom > box.bottom ||
              word.left < box.left ||
              word.right > box.right ||
              over.some(
                (other) =>
                  word.left < other.right &&
                  word.right > other.left &&
                  word.top < other.bottom &&
                  word.bottom > other.top,
              ))
          );
        })
        .map((element) => element.textContent?.trim() ?? '');
    }),
  );
  expect(cut).toEqual([]);
}

/** An example comes once its place is scrolled to: some words by it, brought to the top. */
async function scrollToExample(page: Page, by: string, widget: string): Promise<Locator> {
  await page
    .locator('nc-doc-article')
    .getByText(by)
    .last()
    .evaluate((element) => {
      element.scrollIntoView();
    });
  const example = page.locator(widget).first();
  await expect(example).toBeVisible();
  return example;
}

test.describe('the play page without WebGL2', () => {
  test('says so in a dialog once a visit, then in the picture, and reports no crash', async ({
    page,
  }) => {
    await servePreset(page, 'platformer');
    const crashes: string[] = [];
    await page.route('**/reports/crash', (route) => {
      crashes.push(route.request().postData() ?? '');
      return route.fulfill({ status: 204 });
    });
    await page.goto(PLAY);

    const dialog = page.getByRole('dialog', { name: TITLE });
    await expect(dialog).toContainText("Check your browser's settings");
    await expect(dialog).not.toContainText('can still be edited');
    const check = dialog.getByRole('link', { name: 'Check WebGL2 in this browser' });
    await expect(check).toHaveAttribute('href', 'https://get.webgl.org/webgl2/');
    await expect(check).toHaveAttribute('target', '_blank');
    await expect(check).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(dialog.getByRole('button', { name: 'Close' }).first()).toBeFocused();
    await dialog.getByRole('button', { name: 'Close' }).last().click();
    await expect(dialog).toHaveCount(0);

    const alert = page.getByRole('alert');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cave Diver');
    await expect(alert.getByRole('heading', { level: 2 })).toHaveText(TITLE);
    await expect(alert).toContainText("Check your browser's settings");
    await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeDisabled();
    await expectWhole(page);

    await page.reload();
    await expect(alert).toContainText(TITLE);
    await expect(dialog).toHaveCount(0);
    expect(crashes).toEqual([]);
  });

  for (const { width, height } of [
    { width: 1440, height: 900 },
    { width: 568, height: 320 },
    { width: 390, height: 844 },
  ]) {
    test(`keeps the message clear of the transport in fullscreen, at ${String(width)}x${String(height)}`, async ({
      page,
    }) => {
      await servePreset(page, 'platformer');
      await page.setViewportSize({ width, height });
      await page.goto(PLAY);
      await page.getByRole('dialog').waitFor();
      await page.keyboard.press('Escape');
      await page.getByRole('button', { name: 'Fullscreen' }).click();
      await expect.poll(() => page.evaluate(() => document.fullscreenElement !== null)).toBe(true);

      await expect(page.getByRole('alert')).toContainText("Check your browser's settings");
      await expectWhole(page);
    });
  }

  for (const width of [320, 390, 768]) {
    test(`shows the whole message and no touch pad at ${String(width)}px`, async ({ browser }) => {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        hasTouch: true,
        isMobile: true,
      });
      const page = await context.newPage();
      await servePreset(page, 'platformer');
      await page.goto(PLAY);
      await page.keyboard.press('Escape');

      await expect(page.getByRole('dialog')).toHaveCount(0);
      await expectWhole(page);
      await expect(page.locator('nc-virtual-pad')).toHaveCount(0);
      await context.close();
    });
  }
});

test.describe('the editor without WebGL2', () => {
  test('says what still works, and lets the code be edited', async ({ page }) => {
    await mockEditor(page);
    await page.goto(editorUrl('code'));

    const dialog = page.getByRole('dialog', { name: TITLE });
    await expect(dialog).toContainText(
      'Code, sprites, maps and sounds can still be edited and saved.',
    );
    await dialog.getByRole('button', { name: 'Edit without preview' }).click();
    await expect(dialog).toHaveCount(0);

    await expectWhole(page);
    await expect(page.locator('nc-console-lines')).toContainText(
      'WebGL2 not available: the game did not start.',
    );
    await page.locator('.cm-content').click();
    await page.keyboard.insertText('-- still here');
    await expect(page.locator('.cm-content')).toContainText('-- still here');
  });

  test('keeps a way to the text in the popped-out preview, and gives the focus back', async ({
    page,
  }) => {
    await mockEditor(page);
    await page.goto(editorUrl('code'));
    await page.getByRole('button', { name: 'Edit without preview' }).click();
    await page.getByRole('button', { name: 'Pop the viewer out' }).click();

    await expect(page.getByRole('alert')).toContainText('WebGL2 not available');
    await expectWhole(page);
    const help = page.getByRole('button', { name: 'Help with WebGL2' });
    await help.click();
    const dialog = page.getByRole('dialog', { name: TITLE });
    await expect(dialog).toContainText('can still be edited');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(help).toBeFocused();
  });

  test('promises no edit to someone who only looks at the game', async ({ page }) => {
    await mockEditor(page, { staff: true });
    await page.goto(`/edit/${PROJECT_ID}/code`);

    const dialog = page.getByRole('dialog', { name: TITLE });
    await expect(dialog.getByRole('button', { name: 'Close' })).toHaveCount(2);
    await expect(dialog).not.toContainText('can still be edited');
  });
});

test.describe('an embed without WebGL2', () => {
  test('opens no dialog, and says the whole text where it is wide', async ({ page }) => {
    await servePreset(page, 'platformer');
    await page.setViewportSize({ width: 640, height: 360 });
    await page.goto(EMBED);

    await expect(page.getByRole('alert')).toContainText(TITLE);
    await expect(page.getByRole('alert')).toContainText("Check your browser's settings");
    await expect(page.getByRole('link', { name: 'Help with WebGL2' })).toHaveCount(0);
    await expectWhole(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });

  for (const { width, height, title } of [
    { width: 480, height: 270, title: TITLE },
    { width: 320, height: 180, title: 'WebGL2 not available' },
  ]) {
    test(`leads to the game's page instead at ${String(width)}px`, async ({ page }) => {
      await servePreset(page, 'platformer');
      await page.setViewportSize({ width, height });
      await page.goto(EMBED);

      const alert = page.getByRole('alert');
      await expect(alert.getByRole('heading')).toHaveText(title);
      await expect(alert).not.toContainText("Check your browser's settings");
      await expectWhole(page);
      const help = page.getByRole('link', { name: 'Help with WebGL2' });
      await expect(help).toHaveText('Help');
      await expect(help).toHaveAttribute('href', PLAY);
      await expect(help).toHaveAttribute('target', '_blank');
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }
});

test.describe('what is only read without WebGL2', () => {
  for (const width of [320, 390, 1440]) {
    test(`an example of the docs offers Help, which opens the dialog, at ${String(width)}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/learn/editors/code');
      const widget = await scrollToExample(page, 'how many rings it drew', 'nc-mini-editor');

      await expectWhole(page);
      await expect(widget.locator('nc-webgl-missing')).not.toContainText('Check your browser');
      await expect(widget.locator('nc-console-lines')).toContainText('WebGL2 not available');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      const help = widget.getByRole('button', { name: 'Help with WebGL2' });
      await help.click();
      const dialog = page.getByRole('dialog', { name: TITLE });
      await expect(dialog).toContainText("Check your browser's settings");
      await expect(dialog).not.toContainText('can still be edited');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(help).toBeFocused();
    });

    test(`each screen of a two-player example offers Help at ${String(width)}px`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      await page.goto('/learn/tutorials/pong');
      const widget = await scrollToExample(page, 'How it all fits together', 'nc-mini-net-editor');

      await expect(widget.getByRole('button', { name: 'Help with WebGL2' })).toHaveCount(2);
      await expectWhole(page);
      await expect(page.getByRole('dialog')).toHaveCount(0);
    });
  }

  test('neither the landing page nor the hub opens a dialog', async ({ page }) => {
    await mockHub(page);
    await page.goto('/');
    await page.locator('nc-landing-page nav').getByRole('link', { name: 'Try it' }).click();
    await expect(page.locator('nc-mini-editor').getByRole('alert')).toContainText(
      "Check your browser's settings",
    );
    await expectWhole(page);
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await mockSignedIn(page);
    await page.goto('/hub');
    await expect(page.locator('nc-shelf').first()).toBeVisible();
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});
