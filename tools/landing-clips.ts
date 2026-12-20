/**
 * Records the two clips of the landing's "Build it together" section
 * (`apps/web/public/landing/art-collab.mp4` and `code-collab.mp4`): two people in the editor on the
 * same game, filmed from the first one's window while the second draws or types beside them.
 *
 * Run it again whenever the editor changes enough to date the clips:
 *
 *   1. The Backend dev stack on http://localhost:3000 with `npm run seed:dev` run (the two accounts
 *      below are its people), and this app served: `npx ng serve web --port 3017`.
 *   2. NAUCTO_CLIP_OWNER and NAUCTO_CLIP_GUEST, the e-mails of two seeded accounts, and
 *      NAUCTO_SEED_PASSWORD, kept in a gitignored `.env.*` file and exported into the shell.
 *   3. `npm run landing:clips` (both clips) or `npm run landing:clips -- art` (or `code`).
 *
 * The owner's game named `Platformer` is deleted and made again from the Platformer tutorial each
 * run, with the guest as a collaborator, so a run starts from the same document. Frames come from
 * the DevTools screencast, timed as they arrive, and ffmpeg makes the mp4 (ffmpeg on the PATH).
 * Headless Chromium draws no pointer, so the owner's window gets a drawn arrow that follows the
 * mouse.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { type Browser, chromium, type Page } from '@playwright/test';

import { getEnv, getOptionalEnv } from './env';

const API = getOptionalEnv('NAUCTO_API', 'http://localhost:3000');
const APP = getOptionalEnv('E2E_BASE_URL', 'http://localhost:3017');
const OWNER = getEnv('NAUCTO_CLIP_OWNER');
const GUEST = getEnv('NAUCTO_CLIP_GUEST');
const PASSWORD = getEnv('NAUCTO_SEED_PASSWORD');

const GAME = 'Platformer';
const WORK = join('node_modules', '.cache', 'landing-clips');
const OUT = join('apps', 'web', 'public', 'landing');
/** The landing's frame is 4:3; the window is filmed at twice its size and scaled to the output. */
const VIEWPORT = { width: 1360, height: 1020 };
const OUTPUT = { width: 1600, height: 1200 };
const FPS = 30;

/** Headless Chromium draws no pointer: this arrow, in the kit's pixel, follows the mouse instead. */
const POINTER = `
addEventListener('DOMContentLoaded', () => {
  const arrow = document.createElement('div');
  arrow.innerHTML = '<svg width="22" height="33" viewBox="0 0 8 12" shape-rendering="crispEdges">'
    + '<path fill="#16171c" d="M0 0h1v1h1v1h1v1h1v1h1v1h1v1h1v1h1v1h-3v1h1v2h-1v1h-1v-2h-1v-1h-1v1h-1v1h-1z"/>'
    + '<path fill="#fff" d="M1 2h1v1h1v1h1v1h1v1h1v1h-2v1h1v2h-1v-2h-1v-1h-1v1h-1z"/></svg>';
  Object.assign(arrow.style, {
    position: 'fixed', left: '0', top: '0', pointerEvents: 'none', zIndex: '2147483647',
    transform: 'translate(-100px, -100px)',
  });
  document.documentElement.append(arrow);
  addEventListener('pointermove', (event) => {
    arrow.style.transform = 'translate(' + event.clientX + 'px, ' + event.clientY + 'px)';
  }, { capture: true, passive: true });
});
`;

async function api<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const { token, ...rest } = init;
  const res = await fetch(`${API}${path}`, {
    ...rest,
    headers: {
      ...(typeof rest.body === 'string' ? { 'content-type': 'application/json' } : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
  });
  if (!res.ok) {
    throw new Error(`${String(res.status)} ${rest.method ?? 'GET'} ${path}: ${await res.text()}`);
  }
  const text = await res.text();
  return (text ? JSON.parse(text) : null) as T;
}

/** A fresh `Platformer` for the owner, from the tutorial, shared with the guest. */
async function prepareGame(): Promise<string> {
  const content = join(WORK, 'platformer.bin');
  execFileSync(
    'node',
    ['tools/run-ts.mjs', 'tools/seed-content.ts', '--content-only', content, 'Platformer Tutorial'],
    { stdio: 'inherit' },
  );
  const { access_token: token } = await api<{ access_token: string }>('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ email: OWNER, password: PASSWORD }),
  });
  const mine = await api<{ projects: { id: string; name: string }[] }>('/projects?limit=100', {
    token,
  });
  for (const old of mine.projects.filter((project) => project.name === GAME)) {
    await api<unknown>(`/projects/${old.id}`, { method: 'DELETE', token });
  }
  const project = await api<{ id: string }>('/projects', {
    method: 'POST',
    token,
    body: JSON.stringify({ name: GAME, shortDesc: 'A tiny run-and-jump.' }),
  });
  const form = new FormData();
  form.append('file', new Blob([readFileSync(content)]), `${GAME}.ncto`);
  await api<unknown>(`/projects/${project.id}/content`, { method: 'PATCH', token, body: form });
  await api<unknown>(`/projects/${project.id}/add-collaborator`, {
    method: 'PATCH',
    token,
    body: JSON.stringify({ email: GUEST }),
  });
  return project.id;
}

/** A signed-in window on `path`, with the analytics question already answered no. */
async function open(browser: Browser, email: string, path: string, filmed: boolean): Promise<Page> {
  const context = await browser.newContext({
    viewport: VIEWPORT,
    deviceScaleFactor: filmed ? 2 : 1,
    colorScheme: 'dark',
    reducedMotion: 'no-preference',
  });
  await context.addCookies([
    {
      name: 'naucto_consent',
      value: encodeURIComponent(JSON.stringify({ v: 1, analytics: false, at: Date.now() })),
      url: APP,
    },
  ]);
  if (filmed) {
    await context.addInitScript(POINTER);
  }
  // The refresh cookie the login sets is what the app's silent refresh signs in with at boot.
  await context.request.post(`${API}/auth/login`, { data: { email, password: PASSWORD } });
  const page = await context.newPage();
  await page.goto(`${APP}${path}`);
  return page;
}

/**
 * Films `page` until the returned stop is awaited, then encodes the frames to `file`. The
 * screencast sends a frame only when something changed, so each one is held until the next.
 */
async function film(page: Page, file: string): Promise<() => Promise<void>> {
  const dir = join(WORK, 'frames');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const frames: { name: string; at: number }[] = [];
  const cdp = await page.context().newCDPSession(page);
  cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
    const name = `${String(frames.length).padStart(5, '0')}.jpg`;
    writeFileSync(join(dir, name), Buffer.from(data, 'base64'));
    frames.push({ name, at: metadata.timestamp ?? Date.now() / 1000 });
    void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
  });
  await cdp.send('Page.startScreencast', {
    format: 'jpeg',
    quality: 95,
    maxWidth: VIEWPORT.width * 2,
    maxHeight: VIEWPORT.height * 2,
  });
  return async () => {
    const end = Date.now() / 1000;
    await cdp.send('Page.stopScreencast');
    const list = frames.flatMap((frame, i) => [
      `file '${frame.name}'`,
      `duration ${((frames[i + 1]?.at ?? end) - frame.at).toFixed(4)}`,
    ]);
    // The concat demuxer takes the last entry's duration only when the file is named again.
    list.push(`file '${frames.at(-1)?.name ?? ''}'`);
    writeFileSync(join(dir, 'frames.txt'), list.join('\n'));
    execFileSync(
      'ffmpeg',
      [
        ...['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0'],
        ...['-i', join(dir, 'frames.txt')],
        ...[
          '-vf',
          `fps=${String(FPS)},scale=${String(OUTPUT.width)}:${String(OUTPUT.height)}:flags=lanczos:out_range=tv,format=yuv420p`,
        ],
        ...['-c:v', 'libx264', '-preset', 'veryslow', '-crf', '22', '-tune', 'animation'],
        ...['-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-an', file],
      ],
      { stdio: 'inherit' },
    );
  };
}

const pause = (page: Page, ms: number): Promise<void> => page.waitForTimeout(ms);

/** Where the mouse is, per page, so a move can be eased from it at a hand's speed. */
const pointers = new WeakMap<Page, { x: number; y: number }>();

async function glide(page: Page, x: number, y: number, pxPerStep = 14): Promise<void> {
  const from = pointers.get(page) ?? { x: VIEWPORT.width / 2, y: VIEWPORT.height - 40 };
  const steps = Math.max(2, Math.round(Math.hypot(x - from.x, y - from.y) / pxPerStep));
  for (let i = 1; i <= steps; i++) {
    const eased = 0.5 - Math.cos((Math.PI * i) / steps) / 2;
    await page.mouse.move(from.x + (x - from.x) * eased, from.y + (y - from.y) * eased);
    await pause(page, 12);
  }
  pointers.set(page, { x, y });
}

async function clickOn(page: Page, selector: ReturnType<Page['locator']>): Promise<void> {
  const box = await selector.boundingBox();
  if (!box) {
    throw new Error(`nothing to click: ${selector.toString()}`);
  }
  await glide(page, box.x + box.width / 2, box.y + box.height / 2);
  await pause(page, 120);
  await page.mouse.down();
  await pause(page, 60);
  await page.mouse.up();
}

/**
 * Paints `rows` (one character per pixel, a palette slot in hex or `.` for none) with the pen into
 * the 8×8 sprite at cell (`cellX`, `cellY`), a stroke per run of one colour as a hand would.
 */
async function paint(page: Page, cellX: number, cellY: number, rows: string[]): Promise<void> {
  const canvas = page.getByRole('img', { name: 'Sprite canvas' });
  const box = await canvas.boundingBox();
  if (!box) {
    throw new Error('no sprite canvas');
  }
  const zoom = box.width / 128;
  const at = (x: number, y: number): [number, number] => [
    box.x + (cellX * 8 + x + 0.5) * zoom,
    box.y + (cellY * 8 + y + 0.5) * zoom,
  ];
  const swatches = page.locator('nc-panel-column nc-swatch-picker').last().locator('button');
  const colours = [...new Set(rows.join('').replaceAll('.', ''))];
  for (const colour of colours) {
    await clickOn(page, swatches.nth(Number.parseInt(colour, 16)));
    await pause(page, 200);
    for (const [y, row] of rows.entries()) {
      for (const run of row.matchAll(new RegExp(`${colour}+`, 'g'))) {
        const start = run.index;
        const end = start + run[0].length - 1;
        await glide(page, ...at(start, y), 22);
        await page.mouse.down();
        for (let x = start + 1; x <= end; x++) {
          await glide(page, ...at(x, y), 8);
        }
        await page.mouse.up();
        await pause(page, 40);
      }
    }
  }
}

/** Both canvases zoomed on the top rows of the sheet, so the pixels being painted read. */
async function zoomOnTop(page: Page, clicks: number): Promise<void> {
  const zoomIn = page.getByRole('button', { name: 'Zoom in' }).first();
  for (let i = 0; i < clicks; i++) {
    await zoomIn.click();
  }
  await page.getByRole('img', { name: 'Sprite canvas' }).evaluate((canvas) => {
    for (let el = canvas.parentElement; el; el = el.parentElement) {
      el.scrollTo({ left: 0, top: 0 });
    }
  });
}

const COIN = [
  '..4444..',
  '.444444.',
  '44455444',
  '44454444',
  '44444444',
  '44444444',
  '.444444.',
  '..4444..',
];
const HEART = [
  '.77..77.',
  '77777777',
  '77777777',
  '77777777',
  '.777777.',
  '..7777..',
  '...77...',
  '........',
];

async function artClip(browser: Browser, id: string): Promise<void> {
  const owner = await open(browser, OWNER, `/edit/${id}/art`, true);
  const guest = await open(browser, GUEST, `/edit/${id}/art`, false);
  for (const page of [owner, guest]) {
    await page.getByRole('img', { name: 'Sprite canvas' }).waitFor();
    await zoomOnTop(page, 5);
  }
  await pause(owner, 2500);
  const stop = await film(owner, join(OUT, 'art-collab.mp4'));
  await pause(owner, 600);
  await Promise.all([
    paint(owner, 1, 4, COIN),
    (async () => {
      await pause(guest, 900);
      await paint(guest, 4, 4, HEART);
    })(),
  ]);
  await glide(owner, VIEWPORT.width * 0.45, VIEWPORT.height * 0.75);
  await glide(guest, VIEWPORT.width * 0.3, VIEWPORT.height * 0.6);
  await pause(owner, 1200);
  await stop();
  await owner.context().close();
  await guest.context().close();
}

/** One key at a time, at a typist's uneven pace. */
async function typeOut(page: Page, text: string): Promise<void> {
  for (const char of text) {
    await page.keyboard.type(char);
    await pause(page, 55 + Math.random() * 90);
  }
}

/** Puts the caret at the end of the last line that reads `text`, by a click as a person would. */
async function clickLineEnd(page: Page, text: string): Promise<void> {
  const line = page.locator('.cm-line', { hasText: text }).last();
  const box = await line.boundingBox();
  if (!box) {
    throw new Error(`no line reading ${text}`);
  }
  const width = await line.evaluate((el) => {
    const range = el.ownerDocument.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().width;
  });
  await glide(page, box.x + width + 40, box.y + box.height / 2);
  await pause(page, 150);
  await page.mouse.down();
  await page.mouse.up();
  await page.keyboard.press('End');
}

async function codeClip(browser: Browser, id: string): Promise<void> {
  const owner = await open(browser, OWNER, `/edit/${id}/code`, true);
  const guest = await open(browser, GUEST, `/edit/${id}/code`, false);
  for (const page of [owner, guest]) {
    await page.locator('.cm-content').waitFor({ timeout: 60_000 });
    await page.locator('.cm-content').click();
    await page.keyboard.press('Control+End');
  }
  // Room under the last function: at the very bottom of the scroll, the completions that open
  // under the line being typed would run under the status bar.
  for (let i = 0; i < 6; i++) {
    await owner.keyboard.press('Enter');
  }
  await owner.getByRole('button', { name: 'Play' }).first().click();
  await clickLineEnd(guest, 'gfx.clear(11)');
  await glide(owner, VIEWPORT.width * 0.55, VIEWPORT.height * 0.88);
  await pause(owner, 2500);
  const stop = await film(owner, join(OUT, 'code-collab.mp4'));
  // One after the other, so each change is seen landing on the game before the next begins.
  await pause(guest, 1200);
  for (let i = 0; i < 3; i++) {
    await guest.keyboard.press('Backspace');
    await pause(guest, 160);
  }
  await typeOut(guest, '9)');
  await pause(owner, 1500);
  await clickLineEnd(owner, 'draw_player()');
  await pause(owner, 300);
  await owner.keyboard.press('Enter');
  // Every gap under the 400 ms after which AUTO runs the code again: a pause on a line half
  // written would run it, and fill the console with its syntax error.
  await typeOut(owner, 'gfx.fill_c');
  await pause(owner, 250);
  await owner.keyboard.press('Enter');
  await pause(owner, 250);
  await typeOut(owner, '268, 36, 12, 5)');
  await pause(owner, 300);
  await glide(owner, VIEWPORT.width * 0.55, VIEWPORT.height * 0.88);
  await pause(owner, 2200);
  await stop();
  await owner.context().close();
  await guest.context().close();
}

async function main(): Promise<void> {
  const which = process.argv[2] ?? 'both';
  mkdirSync(WORK, { recursive: true });
  const id = await prepareGame();
  const browser = await chromium.launch();
  try {
    if (which === 'art' || which === 'both') {
      await artClip(browser, id);
    }
    if (which === 'code' || which === 'both') {
      await codeClip(browser, id);
    }
  } finally {
    await browser.close();
  }
}

await main();
