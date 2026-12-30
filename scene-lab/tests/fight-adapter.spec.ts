import { pinRoundSeed } from './round-seed.ts';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/** The fixture lives in the dev server only. */
const hostUrl = harness.devUrl('/tests/fixtures/fight-host.html');
/** Logical adapter checks opt into the existing arena raster opt-in; visual checks keep the full one. */
const REDUCED = '?renderScale=0.25';

interface Raster { width: number; height: number; cssWidth: number; cssHeight: number; scale: string }
const raster = (page: Page): Promise<Raster> => page.evaluate(() => {
  const canvas = document.querySelector<HTMLCanvasElement>('#arena')!;
  return {
    width: canvas.width,
    height: canvas.height,
    cssWidth: canvas.clientWidth,
    cssHeight: canvas.clientHeight,
    scale: canvas.dataset.renderScale ?? '',
  };
});

interface HostState {
  mounts: number;
  ready: number;
  errors: string[];
  results: string[];
  pauses: number;
  resumes: number;
  continues: number;
  retries: number;
  quits: number;
  sound: boolean;
  phase: string | null;
}

async function state(page: Page): Promise<HostState> {
  return page.evaluate(() => {
    const host = (window as unknown as {
      fightHost: {
        state: Omit<HostState, 'phase'>;
        phase: () => string | null;
        audioEnabled: () => boolean | null;
        frames: () => number;
      };
    }).fightHost;
    return { ...host.state, phase: host.phase() };
  });
}
async function open(page: Page, query = ''): Promise<void> {
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`${hostUrl}${query}`);
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toMatch(/countdown|fighting/);
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.clock.runFor(1800);
}
async function number(page: Page, key: string): Promise<number> {
  return Number(await page.locator('#arena').getAttribute(`data-${key}`));
}
type AudioWindow = Window & { audioContexts: AudioContext[] };
/** Records the fight audio contexts created by the page. */
async function trackAudio(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const browser = window as unknown as AudioWindow;
    browser.audioContexts = [];
    const Native = window.AudioContext;
    window.AudioContext = class extends Native {
      constructor() { super(); browser.audioContexts.push(this); }
    };
  });
}
const audioStates = (page: Page) =>
  page.evaluate(() => (window as unknown as AudioWindow).audioContexts.map(context => context.state));
/** Overrides the visibility property only; the test never claims real tab throttling. */
async function setHidden(page: Page, hidden: boolean): Promise<void> {
  await page.evaluate(value => {
    if (value) {
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    } else {
      Reflect.deleteProperty(document, 'hidden');
      Reflect.deleteProperty(document, 'visibilityState');
    }
    document.dispatchEvent(new Event('visibilitychange'));
  }, hidden);
}
/** Records every art request so a closed load can be proven silent. */
function artRequestLog(page: Page): string[] {
  const requests: string[] = [];
  page.on('request', request => {
    const url = request.url();
    if (url.includes('/art/fight/')) requests.push(url.split('/').pop() ?? url);
  });
  return requests;
}
/** Holds the first matching response until released; later matches pass through. */
async function holdFirstRoute(page: Page, pattern: string): Promise<{ started: Promise<void>; release: () => void }> {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let started!: () => void;
  const hit = new Promise<void>(resolve => { started = resolve; });
  let first = true;
  await page.route(pattern, async route => {
    if (!first) { await route.continue().catch(() => undefined); return; }
    first = false;
    started();
    await gate;
    await route.continue().catch(() => undefined);
  });
  return { started: hit, release };
}
async function closeHost(page: Page): Promise<void> {
  await page.evaluate(() => (window as unknown as { fightHost: { close: () => void } }).fightHost.close());
}

test('the adapter host keeps the full arena unless a test opts into the reduced backing store', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'device-independent host raster contract');
  test.setTimeout(60_000);
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });

  // The ordinary fixture URL owns the default full backing store.
  await page.goto(hostUrl);
  await expect.poll(async () => (await state(page)).ready, { timeout: 20_000 }).toBe(1);
  const full = await raster(page);
  expect(full).toMatchObject({ scale: '1', width: 1600, height: 900 });

  // The explicit opt-in shrinks only the backing store; the CSS size and input surface stay.
  await page.goto(`${hostUrl}${REDUCED}`);
  await expect.poll(async () => (await state(page)).ready, { timeout: 20_000 }).toBe(1);
  const reduced = await raster(page);
  expect(reduced).toMatchObject({
    scale: '0.25', width: 400, height: 225,
    cssWidth: full.cssWidth, cssHeight: full.cssHeight,
  });

  // A remount keeps the URL's mode; an unsupported value is isolated by its own URL and falls back.
  await page.locator('#host-mount').click();
  await expect.poll(async () => (await state(page)).ready, { timeout: 20_000 }).toBe(2);
  expect(await raster(page)).toMatchObject({ scale: '0.25', width: 400, height: 225 });
  await page.goto(`${hostUrl}?renderScale=0.5`);
  await expect.poll(async () => (await state(page)).ready, { timeout: 20_000 }).toBe(1);
  expect(await raster(page)).toEqual(full);
});

test('real win keeps fall, K.O. and fade, then continues only from the result screen', async ({ page }, info) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await open(page, '?difficulty=warmup');
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  // The ordinary host URL keeps the full raster for the visual fall and result checks.
  expect(await raster(page)).toMatchObject({ scale: '1', width: 1600, height: 900 });

  await page.keyboard.press('j');
  await page.clock.runFor(30);
  await expect(arena).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(500);
  await page.keyboard.down('l');
  await page.clock.runFor(120);
  expect(await arena.getAttribute('data-player-block')).toMatch(/high|low/);
  await page.keyboard.up('l');
  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  expect((await state(page)).pauses).toBe(1);
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  expect((await state(page)).resumes).toBe(1);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('adapter-fight.png') });

  for (let i = 0; i < 260; i++) {
    if (await arena.getAttribute('data-phase') !== 'fighting') break;
    const px = await number(page, 'player-x'), wx = await number(page, 'worker-x');
    await page.keyboard.up('a'); await page.keyboard.up('d'); await page.keyboard.up('k');
    if (Math.abs(px - wx) > 215) await page.keyboard.down(wx > px ? 'd' : 'a');
    else await page.keyboard.down('k');
    await page.clock.runFor(180);
  }
  await page.keyboard.up('a'); await page.keyboard.up('d'); await page.keyboard.up('k');
  await expect(arena).toHaveAttribute('data-phase', 'ending');
  expect((await state(page)).results).toEqual([]);
  await expect(page.locator('#result-card')).toBeHidden();
  await expect(page.locator('#fight-continue')).toBeHidden();

  await page.clock.runFor(3000);
  await expect(arena).toHaveAttribute('data-phase', 'win');
  const finished = await state(page);
  expect(finished.results).toEqual(['win']);
  expect(finished.continues).toBe(0);
  await expect(page.locator('#result-card')).toBeVisible();
  await expect(page.locator('#fight-continue')).toBeVisible();
  await expect(page.locator('#restart')).toBeHidden();
  await expect(page.locator('#fight-quit')).toBeHidden();
  await expect(page.locator('#next-scene')).toBeHidden();
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('adapter-result.png') });
  await page.locator('#fight-continue').click();
  expect((await state(page)).continues).toBe(1);
  expect(errors).toEqual([]);
});

test('loss offers retry and menu; retry starts a clean fight, and close releases frame loop and input', async ({ page }, info) => {
  test.setTimeout(90_000);
  await open(page);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  for (let i = 0; i < 12 && await arena.getAttribute('data-phase') === 'fighting'; i++) await page.clock.runFor(2000);
  await page.clock.runFor(3000);
  await expect(arena).toHaveAttribute('data-phase', 'loss');
  const lost = await state(page);
  expect(lost.results).toEqual(['loss']);
  await expect(page.locator('#fight-continue')).toBeHidden();
  await expect(page.locator('#restart')).toBeVisible();
  await expect(page.locator('#fight-quit')).toBeVisible();
  await expect(page.locator('#next-scene')).toBeHidden();
  await page.locator('.arena-shell').screenshot({ path: info.outputPath('adapter-loss.png') });

  await page.locator('#restart').click();
  await expect.poll(async () => (await state(page)).mounts).toBe(2);
  await expect(arena).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  const retried = await state(page);
  expect(retried.retries).toBe(1);
  expect(retried.results).toEqual(['loss']);
  await expect(page.locator('#player-health')).toHaveAttribute('aria-valuenow', '200');
  await expect(page.locator('#worker-health')).toHaveAttribute('aria-valuenow', '240');
  expect(Number(await page.locator('#timer').textContent())).toBeGreaterThan(80);

  const pauses = (await state(page)).pauses;
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  expect((await state(page)).pauses).toBe(pauses + 1);
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  await page.keyboard.down('d');
  await page.clock.runFor(150);
  await page.locator('#host-close').click();
  const frames = await page.evaluate(() => (window as unknown as { fightHost: { frames: () => number } }).fightHost.frames());
  await page.clock.runFor(500);
  expect(await page.evaluate(() => (window as unknown as { fightHost: { frames: () => number } }).fightHost.frames())).toBe(frames);
  expect((await state(page)).phase).toBeNull();
  await page.keyboard.up('d');

  await page.locator('#host-mount').click();
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toMatch(/countdown|fighting/);
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  const x = await number(page, 'player-x');
  await page.evaluate(() => document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyD', repeat: true, bubbles: true })));
  await page.clock.runFor(400);
  expect(await number(page, 'player-x')).toBe(x);
  await page.keyboard.press('j');
  await page.clock.runFor(420);
  await expect(arena).toHaveAttribute('data-player-action', '');
  if (info.project.name === 'mobile') {
    await expect(page.locator('[data-input=right]')).not.toHaveClass(/active/);
  }
});

test('missing art blocks the game fight and offers reload retry or menu', async ({ page }) => {
  test.setTimeout(60_000);
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.route('**/art/fight/worker-0.webp', route => route.abort());
  await page.goto(`${hostUrl}${REDUCED}`);
  await expect.poll(async () => (await state(page)).errors.length).toBe(1);
  const failed = await state(page);
  expect(failed.results).toEqual([]);
  expect(failed.ready).toBe(0);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'menu');
  await expect(page.locator('#load-status')).toContainText('Не загрузился рисунок');
  await expect(page.locator('#start')).toHaveText('ПОВТОРИТЬ ЗАГРУЗКУ');
  await page.locator('#load-quit').click();
  expect((await state(page)).quits).toBe(1);
  expect((await state(page)).phase).toBeNull();

  await page.unroute('**/art/fight/worker-0.webp');
  await page.locator('#host-mount').click();
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toMatch(/countdown|fighting/);
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  expect((await state(page)).results).toEqual([]);
});

test('closing during a delayed manifest cancels the load without requesting art or late callbacks', async ({ page }) => {
  test.setTimeout(60_000);
  const requests = artRequestLog(page);
  const held = await holdFirstRoute(page, '**/art/fight/manifest.json');
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`${hostUrl}${REDUCED}`);
  await held.started;
  await closeHost(page);
  await page.waitForTimeout(100);
  expect(requests).toEqual(['manifest.json']);

  held.release();
  await page.waitForTimeout(500);
  expect(requests).toEqual(['manifest.json']);
  const closed = await state(page);
  expect(closed.ready).toBe(0);
  expect(closed.errors).toEqual([]);
  expect(closed.phase).toBeNull();
});

test('closing while images are in flight releases the batch without late callbacks', async ({ page }) => {
  test.setTimeout(60_000);
  const requests = artRequestLog(page);
  const held = await holdFirstRoute(page, '**/art/fight/worker-0.webp');
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`${hostUrl}${REDUCED}`);
  await held.started;
  await page.waitForTimeout(200);
  expect(requests.length).toBeGreaterThan(1);

  await closeHost(page);
  await page.waitForTimeout(100);
  const afterClose = requests.length;
  held.release();
  await page.waitForTimeout(500);
  expect(requests.length).toBe(afterClose);
  const closed = await state(page);
  expect(closed.ready).toBe(0);
  expect(closed.errors).toEqual([]);
  expect(closed.phase).toBeNull();
});

test('a slow manifest within the wait budget still completes', async ({ page }) => {
  test.setTimeout(60_000);
  const held = await holdFirstRoute(page, '**/art/fight/manifest.json');
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`${hostUrl}${REDUCED}`);
  await held.started;
  await page.clock.runFor(15_000);
  expect((await state(page)).errors).toEqual([]);
  expect((await state(page)).ready).toBe(0);

  held.release();
  await expect.poll(async () => (await state(page)).ready, { timeout: 20_000 }).toBe(1);
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toMatch(/countdown|fighting/);
  expect((await state(page)).errors).toEqual([]);
});

test('a stalled load times out into retry, and the retried load ignores the stale attempt', async ({ page }) => {
  test.setTimeout(60_000);
  const held = await holdFirstRoute(page, '**/art/fight/manifest.json');
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`${hostUrl}${REDUCED}`);
  await held.started;
  await page.clock.runFor(20_500);
  await expect(page.locator('#load-status')).toContainText('20 с');
  await expect(page.locator('#start')).toHaveText('ПОВТОРИТЬ ЗАГРУЗКУ');
  const failed = await state(page);
  expect(failed.errors).toHaveLength(1);
  expect(failed.ready).toBe(0);
  expect(failed.phase).toBe('menu');

  await page.locator('#start').click();
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toMatch(/countdown|fighting/);
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  held.release();
  await page.waitForTimeout(300);
  const recovered = await state(page);
  expect(recovered.ready).toBe(1);
  expect(recovered.errors).toHaveLength(1);
});

test('a failed image releases its batch and an in-place retry starts a fresh load', async ({ page }) => {
  test.setTimeout(60_000);
  const manifests: string[] = [];
  page.on('request', request => { if (request.url().endsWith('/art/fight/manifest.json')) manifests.push(request.url()); });
  let failed = false;
  await page.route('**/art/fight/worker-0.webp', async route => {
    if (!failed) { failed = true; await route.abort(); return; }
    await route.continue().catch(() => undefined);
  });
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`${hostUrl}${REDUCED}`);
  await expect.poll(async () => (await state(page)).errors.length).toBe(1);
  expect((await state(page)).ready).toBe(0);
  expect(manifests).toHaveLength(1);

  await page.locator('#start').click();
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toMatch(/countdown|fighting/);
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  const recovered = await state(page);
  expect(recovered.ready).toBe(1);
  expect(recovered.errors).toHaveLength(1);
  expect(manifests).toHaveLength(2);
});

test('a delayed load that finishes blurred holds the countdown until an explicit resume', async ({ page }) => {
  test.setTimeout(60_000);
  await trackAudio(page);
  const held = await holdFirstRoute(page, '**/art/fight/manifest.json');
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`${hostUrl}${REDUCED}`);
  await held.started;
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  held.release();

  const arena = page.locator('#arena');
  await expect.poll(async () => (await state(page)).ready, { timeout: 20_000 }).toBe(1);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  const waiting = await state(page);
  expect(waiting.pauses).toBe(1);
  expect(waiting.resumes).toBe(0);
  expect(waiting.errors).toEqual([]);
  await expect(page.locator('#timer')).toHaveText('90');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
  expect(await number(page, 'time')).toBe(0);
  expect(await audioStates(page)).toEqual([]);

  await page.clock.runFor(4000);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  expect(await number(page, 'time')).toBe(0);
  await expect(page.locator('#timer')).toHaveText('90');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');

  // Returning focus neither resumes nor replays the launch that became ready blurred.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.runFor(1000);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  expect((await state(page)).pauses).toBe(1);
  expect((await state(page)).resumes).toBe(0);

  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
  expect((await state(page)).resumes).toBe(1);
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  expect(await number(page, 'time')).toBeGreaterThan(0);
  await expect.poll(() => audioStates(page)).toEqual(['running']);
});

test('a tab hidden during the load starts paused, and a held direction or a remount cannot slip through', async ({ page }) => {
  test.setTimeout(90_000);
  const held = await holdFirstRoute(page, '**/art/fight/manifest.json');
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.goto(`${hostUrl}${REDUCED}`);
  await held.started;
  await setHidden(page, true);
  held.release();

  const arena = page.locator('#arena');
  await expect.poll(async () => (await state(page)).ready, { timeout: 20_000 }).toBe(1);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  expect((await state(page)).pauses).toBe(1);
  await expect(page.locator('#timer')).toHaveText('90');
  expect(await number(page, 'time')).toBe(0);
  await page.clock.runFor(3000);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  expect(await number(page, 'time')).toBe(0);

  // Becoming visible again is not a resume.
  await setHidden(page, false);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.clock.runFor(1000);
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  expect((await state(page)).resumes).toBe(0);
  await page.locator('#resume').click();
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  // A direction held before hiding is dropped; the resumed fight needs a fresh press.
  await page.keyboard.down('d');
  await page.clock.runFor(150);
  await setHidden(page, true);
  await page.keyboard.up('d');
  await setHidden(page, false);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  const x = await number(page, 'player-x');
  await page.locator('#resume').click();
  await page.clock.runFor(400);
  expect(await number(page, 'player-x')).toBe(x);

  // A fresh mount does not inherit the previous launch pause.
  await closeHost(page);
  await page.locator('#host-mount').click();
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toMatch(/countdown|fighting/);
  expect((await state(page)).pauses).toBe(2);
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
});

test('shared sound setting is applied on start and survives a remount', async ({ page }) => {
  test.setTimeout(60_000);
  await open(page, REDUCED);
  const audioEnabled = () => page.evaluate(() => (window as unknown as { fightHost: { audioEnabled: () => boolean | null } }).fightHost.audioEnabled());
  expect(await audioEnabled()).toBe(true);
  await page.locator('#host-sound').click();
  expect(await audioEnabled()).toBe(false);
  await page.locator('#host-mount').click();
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toMatch(/countdown|fighting/);
  expect(await audioEnabled()).toBe(false);
  await page.locator('#host-sound').click();
  expect(await audioEnabled()).toBe(true);
});

test('closing the embedded fight closes its single audio context', async ({ page }) => {
  test.setTimeout(60_000);
  await trackAudio(page);
  await open(page, REDUCED);
  await expect.poll(() => audioStates(page)).toEqual(['running']);
  await closeHost(page);
  await expect.poll(() => audioStates(page)).toEqual(['closed']);
  expect(await audioStates(page)).toHaveLength(1);
});

test('touch cancel and closing release captured pointers without stuck movement', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch controls');
  test.setTimeout(60_000);
  await pinRoundSeed(page);
  // Freeze before mounting. Loading 430 images must not spend any of the opening before this input sequence.
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  await page.clock.pauseAt(new Date('2026-11-20T10:00:00Z'));
  await page.goto(`${hostUrl}?renderScale=0.25&difficulty=warmup`);
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toBe('countdown');
  await page.clock.runFor(1650);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await page.locator('[data-input=light]').tap();
  await page.clock.runFor(30);
  await expect(arena).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(450);
  await page.locator('[data-input=leadKick]').tap();
  await page.clock.runFor(30);
  await expect(arena).toHaveAttribute('data-player-action', 'leadKick');
  await page.clock.runFor(700);
  const block = page.locator('[data-input=block]');
  const blockBox = (await block.boundingBox())!;
  await page.mouse.move(blockBox.x + blockBox.width / 2, blockBox.y + blockBox.height / 2);
  await page.mouse.down();
  await page.clock.runFor(60);
  expect(await arena.getAttribute('data-player-block')).toMatch(/high|low/);
  await page.mouse.up();
  await page.locator('#pause').click();
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  const right = page.locator('[data-input=right]');
  const box = (await right.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(300);
  expect(await number(page, 'player-x')).toBeGreaterThan(500);
  await right.dispatchEvent('pointercancel', { pointerId: 1 });
  await page.mouse.up();
  const x = await number(page, 'player-x');
  await page.clock.runFor(150);
  expect(await number(page, 'player-x')).toBe(x);

  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.clock.runFor(120);
  await page.locator('#host-close').click();
  await page.mouse.up();
  await page.locator('#host-mount').click();
  await expect.poll(async () => (await state(page)).phase, { timeout: 20_000 }).toMatch(/countdown|fighting/);
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  const mountedX = await number(page, 'player-x');
  await page.clock.runFor(400);
  expect(await number(page, 'player-x')).toBe(mountedX);
  await expect(right).not.toHaveClass(/active/);
});
