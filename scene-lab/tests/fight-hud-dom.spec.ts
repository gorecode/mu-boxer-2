import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * HUD DOM write accounting: the app patches the HUD only when a displayed
 * value changes. The counters hook the DOM setters themselves, so the same
 * measurements run against any revision; the reduction assertions only hold
 * for the memoized presenter.
 */
const hostUrl = harness.devUrl('/tests/fixtures/fight-host.html');
/** The write accounting measures DOM calls, not raster work; the reduced store keeps the test fast. */
const REDUCED = '?renderScale=0.25&difficulty=warmup';

interface WriteStats {
  text: number;
  attr: number;
  bool: number;
  style: number;
  dataset: number;
  setterMs: number;
  writes: number;
}

/** Installs per-category DOM write counters before any page script runs. */
async function installWriteCounter(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const stats = { text: 0, attr: 0, bool: 0, style: 0, dataset: 0, setterMs: 0, writes: 0 };
    (window as unknown as { __hudWrites: unknown }).__hudWrites = stats;
    const timed = (run: () => void): void => {
      const start = performance.now();
      run();
      stats.setterMs += performance.now() - start;
      stats.writes++;
    };
    const textDesc = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent');
    if (textDesc?.set) {
      Object.defineProperty(Node.prototype, 'textContent', {
        ...textDesc,
        set(value: unknown) { timed(() => textDesc.set!.call(this, value)); stats.text++; },
      });
    }
    for (const [proto, prop] of [
      [HTMLElement.prototype, 'hidden'],
      [HTMLButtonElement.prototype, 'disabled'],
      [HTMLInputElement.prototype, 'disabled'],
      [HTMLSelectElement.prototype, 'disabled'],
    ] as const) {
      const desc = Object.getOwnPropertyDescriptor(proto, prop);
      if (!desc?.set) continue;
      Object.defineProperty(proto, prop, {
        ...desc,
        set(value: unknown) { timed(() => desc.set!.call(this, value)); stats.bool++; },
      });
    }
    const setAttribute = Element.prototype.setAttribute;
    Element.prototype.setAttribute = function (this: Element, name: string, value: string) {
      // The test runner's snapshot streamer rewrites link hrefs during reads; the HUD never writes them.
      if (name === 'href' || name.startsWith('aria-ref')) { setAttribute.call(this, name, value); return; }
      timed(() => setAttribute.call(this, name, value));
      stats.attr++;
    };
    const proxied = (proto: object, prop: string): void => {
      const desc = Object.getOwnPropertyDescriptor(proto, prop);
      if (!desc?.get) return;
      const proxies = new WeakMap<object, unknown>();
      Object.defineProperty(proto, prop, {
        ...desc,
        get(this: HTMLElement) {
          let proxy = proxies.get(this);
          if (!proxy) {
            const real = desc.get!.call(this);
            proxy = new Proxy(real, {
              // Bound methods keep platform calls such as style.setProperty working.
              get(target: object, key: string) {
                const value = Reflect.get(target, key, target);
                return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
              },
              set(target: unknown, key: string, value: unknown) {
                timed(() => { (target as Record<string, string>)[key] = value as string; });
                stats[prop === 'dataset' ? 'dataset' : 'style']++;
                return true;
              },
            });
            proxies.set(this, proxy);
          }
          return proxy;
        },
      });
    };
    proxied(HTMLElement.prototype, 'dataset');
    proxied(HTMLElement.prototype, 'style');
  });
}

const stats = (page: Page): Promise<WriteStats> =>
  page.evaluate(() => (window as unknown as { __hudWrites: WriteStats }).__hudWrites);

/** Reads the write counters and the arena phase in one task so the fighting frame cannot slip into a countdown slice. */
const statsWithPhase = (page: Page): Promise<WriteStats & { phase: string | null }> =>
  page.evaluate(() => ({
    ...(window as unknown as { __hudWrites: WriteStats }).__hudWrites,
    phase: document.querySelector('#arena')?.getAttribute('data-phase') ?? null,
  }));

const delta = (after: WriteStats, before: WriteStats): WriteStats => ({
  text: after.text - before.text,
  attr: after.attr - before.attr,
  bool: after.bool - before.bool,
  style: after.style - before.style,
  dataset: after.dataset - before.dataset,
  setterMs: after.setterMs - before.setterMs,
  writes: after.writes - before.writes,
});

interface HostState { mounts: number; ready: number; errors: string[]; results: string[]; pauses: number; resumes: number }
async function state(page: Page): Promise<HostState & { phase: string | null }> {
  return page.evaluate(() => {
    const host = (window as unknown as {
      fightHost: { state: HostState; phase: () => string | null };
    }).fightHost;
    return { ...host.state, phase: host.phase() };
  });
}
async function readData(page: Page, key: string): Promise<number> {
  return Number(await page.locator('#arena').getAttribute(`data-${key}`));
}

test('hud write accounting stays proportional to displayed changes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop write accounting');
  test.setTimeout(120_000);
  await installWriteCounter(page);
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  await page.route('**/art/fight/manifest.json', async route => {
    if (!first) { await route.continue().catch(() => undefined); return; }
    first = false;
    await released;
    await route.continue().catch(() => undefined);
  });
  await page.goto(hostUrl + REDUCED);
  const arena = page.locator('#arena');

  // Idle window: the menu waits for art while the frame loop runs; nothing displayed changes.
  await expect.poll(async () => (await state(page)).phase).toBe('menu');
  await page.clock.runFor(2000);
  const idleBefore = await stats(page);
  await page.clock.runFor(1000);
  const idleDelta = delta(await stats(page), idleBefore);
  await info.attach('hud-writes-idle.json', { body: JSON.stringify(idleDelta, null, 2), contentType: 'application/json' });

  // Countdown window: update() runs every frame while only the callout threshold moves.
  release();
  await expect.poll(async () => (await state(page)).ready, { timeout: 20_000 }).toBe(1);
  await expect.poll(async () => (await state(page)).phase).toBe('countdown');
  const countdownBefore = await stats(page);
  await page.clock.runFor(1200);
  const countdownDelta = delta(await stats(page), countdownBefore);
  await info.attach('hud-writes-countdown.json', { body: JSON.stringify(countdownDelta, null, 2), contentType: 'application/json' });
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  // Fighting window: dynamic values must keep flowing while many fields stay stable.
  const gap = async (): Promise<number> =>
    Math.abs(await readData(page, 'worker-x') - await readData(page, 'player-x'));
  const fightBefore = await stats(page);
  await page.keyboard.down('d');
  for (let i = 0; i < 40 && await gap() > 215; i++) await page.clock.runFor(150);
  await page.keyboard.up('d');
  await page.clock.runFor(600);
  expect(await readData(page, 'time')).toBeGreaterThan(0);
  const workerHp = page.locator('#worker-hp');
  // The settle beat keeps the held walk from turning the jab into a buffered forward-series special.
  await page.keyboard.press('j');
  await page.clock.runFor(30);
  await expect(arena).toHaveAttribute('data-player-action', 'jab');
  await page.clock.runFor(500);
  await expect(workerHp).not.toHaveText('240 / 240');
  const fightDelta = delta(await stats(page), fightBefore);
  await info.attach('hud-writes-fighting.json', { body: JSON.stringify(fightDelta, null, 2), contentType: 'application/json' });

  // Pause, resume, restart and a fresh mount must restore the HUD through the same writers.
  await page.keyboard.press('Escape');
  await expect(arena).toHaveAttribute('data-phase', 'paused');
  expect((await state(page)).pauses).toBe(1);
  await page.locator('#resume').click();
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  expect((await state(page)).resumes).toBe(1);
  await page.keyboard.press('KeyR');
  await expect(arena).toHaveAttribute('data-phase', 'countdown');
  await page.clock.runFor(2000);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(workerHp).toHaveText('240 / 240');

  await page.locator('#host-mount').click();
  await expect.poll(async () => (await state(page)).phase).toMatch(/countdown|fighting/);
  await page.clock.runFor(2000);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
  await expect(workerHp).toHaveText('240 / 240');
  await expect(page.locator('#player-hp')).toHaveText('200 / 200');
});

test('stable hud frames make no pointless DOM writes', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop write accounting');
  test.setTimeout(120_000);
  await installWriteCounter(page);
  await page.clock.install({ time: new Date('2026-11-20T09:00:00Z') });
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  await page.route('**/art/fight/manifest.json', async route => {
    if (!first) { await route.continue().catch(() => undefined); return; }
    first = false;
    await released;
    await route.continue().catch(() => undefined);
  });
  await page.goto(hostUrl + REDUCED);
  const arena = page.locator('#arena');

  // Idle: with every displayed value stable the frame loop must not write at all.
  await expect.poll(async () => (await state(page)).phase).toBe('menu');
  await page.clock.runFor(2000);
  const idleBefore = await stats(page);
  await page.clock.runFor(1000);
  const idleDelta = delta(await stats(page), idleBefore);
  await info.attach('hud-writes-idle.json', { body: JSON.stringify(idleDelta, null, 2), contentType: 'application/json' });
  expect(idleDelta.writes, `idle frames must not write: ${JSON.stringify(idleDelta)}`).toBe(0);

  // Countdown: update() runs each frame; the only expected write is the callout threshold.
  release();
  await expect.poll(async () => (await state(page)).ready, { timeout: 20_000 }).toBe(1);
  await expect.poll(async () => (await state(page)).phase).toBe('countdown');
  // Steady countdown frames must not write; the first fighting frame legitimately
  // does. Step in fixed slices and stop before that frame, so a busy shard cannot
  // fold the transition into the measured window.
  const steady = { text: 0, attr: 0, bool: 0, style: 0, dataset: 0, setterMs: 0, writes: 0 };
  for (let elapsed = 0; elapsed < 800 && await arena.getAttribute('data-phase') === 'countdown'; elapsed += 50) {
    const before = await stats(page);
    await page.clock.runFor(50);
    const after = await statsWithPhase(page);
    if (after.phase !== 'countdown') break;
    const slice = delta(after, before);
    for (const key of ['text', 'attr', 'bool', 'style', 'dataset', 'setterMs', 'writes'] as const) steady[key] += slice[key];
  }
  await info.attach('hud-writes-countdown.json', { body: JSON.stringify(steady, null, 2), contentType: 'application/json' });
  expect(steady.writes, `countdown frames must stay near zero: ${JSON.stringify(steady)}`).toBeLessThanOrEqual(2);
  await page.clock.runFor(1000);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');
});
