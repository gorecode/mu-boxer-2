import { skipIntro } from './cutscene-input.ts';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';

const hostUrl = harness.devUrl('/tests/fixtures/fight-host.html');
const REDUCED = '?renderScale=0.25';

interface CameraRead {
  enabled: string | null;
  scale: number;
  left: number;
  top: number;
}

async function camera(page: Page, selector = '#arena'): Promise<CameraRead> {
  const arena = page.locator(selector);
  return {
    enabled: await arena.getAttribute('data-camera'),
    scale: Number(await arena.getAttribute('data-camera-scale')),
    left: Number(await arena.getAttribute('data-camera-left')),
    top: Number(await arena.getAttribute('data-camera-top')),
  };
}

const number = async (page: Page, key: string): Promise<number> => Number(await page.locator('#arena').getAttribute(`data-${key}`));

async function loadStand(page: Page, query = ''): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
  await page.goto(`./fight.html${query}`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-02T10:00:00Z'));
}

async function begin(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
}

function assertWindowContains(read: CameraRead, x: number, y: number): void {
  const screenX = (x - read.left) * read.scale;
  const screenY = (820 - y - read.top) * read.scale;
  expect(screenX).toBeGreaterThanOrEqual(-1);
  expect(screenX).toBeLessThanOrEqual(1601);
  expect(screenY).toBeGreaterThanOrEqual(-1);
  expect(screenY).toBeLessThanOrEqual(901);
}

const coloredBoxes = (page: Page) => page.locator('#arena').evaluate((canvas: HTMLCanvasElement) => {
  const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
  let hit = 0, hurt = 0;
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i] === 255 && pixels[i + 1] === 66 && pixels[i + 2] === 100) hit++;
    if (pixels[i] === 66 && pixels[i + 1] === 232 && pixels[i + 2] === 239) hurt++;
  }
  return { hit, hurt };
});

test('the standalone fight follows by default, keeps HUD screen-space and restarts from a fresh fit', async ({ page }, info) => {
  test.setTimeout(90_000);
  await loadStand(page);
  const menu = await camera(page);
  expect(menu.enabled).toBe('on');
  expect(menu.scale).toBeGreaterThan(1.05);
  await page.locator('#difficulty').selectOption('warmup');
  await begin(page);

  const start = await camera(page);
  const hud = await page.locator('.arena-shell').boundingBox();
  const timer = await page.locator('#timer').boundingBox();
  await page.keyboard.down('d');
  for (let i = 0; i < 90 && (await number(page, 'worker-x')) - (await number(page, 'player-x')) > 300; i++) await page.clock.runFor(20);
  await page.keyboard.up('d');
  const close = await camera(page);
  expect(close.scale).toBeGreaterThan(start.scale);
  expect(Math.abs(close.left - start.left) + Math.abs(close.top - start.top)).toBeGreaterThan(1);
  expect(await page.locator('.arena-shell').boundingBox()).toEqual(hud);
  expect(await page.locator('#timer').boundingBox()).toEqual(timer);
  assertWindowContains(close, await number(page, 'player-x'), await number(page, 'player-y'));
  assertWindowContains(close, await number(page, 'worker-x'), await number(page, 'worker-y'));

  const hp = await page.locator('#worker-hp').textContent();
  await page.keyboard.press('j');
  await page.clock.runFor(140);
  expect(await page.locator('#worker-hp').textContent()).not.toBe(hp);
  await page.locator('#hitboxes').check();
  const boxes = await coloredBoxes(page);
  expect(boxes.hit + boxes.hurt).toBeGreaterThan(100);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${info.project.name}-contact-camera.png`) });

  await page.keyboard.press('Escape');
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'paused');
  const paused = await camera(page);
  await page.clock.runFor(1200);
  expect(await camera(page)).toEqual(paused);
  await page.locator('#resume').click(); await page.clock.runFor(100);

  await page.keyboard.press('r');
  await page.clock.runFor(30);
  const restarted = await camera(page);
  expect(restarted.scale).toBeLessThan(paused.scale);
  expect(restarted).not.toEqual(paused);
  await page.clock.runFor(1770);
  await expect(page.locator('#arena')).toHaveAttribute('data-phase', 'fighting');
  await page.keyboard.down('a'); await page.clock.runFor(3200); await page.keyboard.up('a');
  const wall = await camera(page);
  expect(wall.left).toBe(0);
  expect(wall.left + 1600 / wall.scale).toBeLessThanOrEqual(1600.01);
  assertWindowContains(wall, await number(page, 'player-x'), await number(page, 'player-y'));
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${info.project.name}-wall-camera.png`) });
});

test('reduced motion stays on the baseline view', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await loadStand(page);
  await begin(page);
  expect(await camera(page)).toEqual({ enabled: 'off', scale: 1, left: 0, top: 0 });
  await page.locator('#hitboxes').check();
  expect((await coloredBoxes(page)).hurt).toBeGreaterThan(500);
});

test('the stored DEV camera choice drives the standalone fight', async ({ page, context }, info) => {
  const seed = (target: Page, enabled: boolean) => target.addInitScript((combatCameraEnabled) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1,
      locale: 'ru',
      soundEnabled: true,
      dev: { showHitboxes: false, combatCameraEnabled },
    }));
  }, enabled);

  await seed(page, false);
  await loadStand(page);
  await begin(page);
  expect(await camera(page)).toEqual({ enabled: 'off', scale: 1, left: 0, top: 0 });

  const enabled = await context.newPage();
  await seed(enabled, true);
  await loadStand(enabled);
  await begin(enabled);
  const follow = await camera(enabled);
  expect(follow.enabled).toBe('on');
  expect(follow.scale).toBeGreaterThan(1);
  await enabled.locator('.arena-shell').screenshot({ path: info.outputPath(`${info.project.name}-fight-camera-settings-on.png`) });

  // Blocked storage falls back to the defaults, camera included, without breaking the page.
  const blocked = await context.newPage();
  await blocked.addInitScript(() => {
    const fail = (): never => { throw new Error('storage blocked'); };
    Storage.prototype.getItem = fail;
    Storage.prototype.setItem = fail;
  });
  await loadStand(blocked);
  await begin(blocked);
  expect((await camera(blocked)).enabled).toBe('on');
  await blocked.close();
});

test('the DEV editor and its step previews stay on the baseline view', async ({ page }) => {
  await loadStand(page, REDUCED);
  await page.locator('#training-mode').check();
  await begin(page);
  expect(await camera(page)).toEqual({ enabled: 'off', scale: 1, left: 0, top: 0 });
  await page.locator('#training-freeze').click();
  await page.clock.runFor(50);
  expect(await camera(page)).toEqual({ enabled: 'off', scale: 1, left: 0, top: 0 });
  await page.locator('#training-step').click();
  await page.clock.runFor(20);
  expect(await camera(page)).toEqual({ enabled: 'off', scale: 1, left: 0, top: 0 });
});

test('the host opt-out keeps the model identical while only the view changes', async ({ page, context }, info) => {
  const run = async (target: Page, query: string, label: string) => {
    await target.clock.install({ time: new Date('2026-12-02T09:00:00Z') });
    await target.goto(`${hostUrl}?page=1${query}`);
    await expect(target.locator('#arena')).toHaveAttribute('data-phase', /countdown|fighting/);
    await target.clock.pauseAt(new Date('2026-12-02T10:00:00Z'));
    // Consume the stale frame delta from the paused clock before the deterministic reset.
    await target.clock.runFor(50);
    await target.keyboard.press('r');
    await target.clock.runFor(1800);
    const snapshots: string[] = [];
    const take = async (): Promise<void> => {
      const snapshot = await target.evaluate(() => {
        const arena = document.querySelector<HTMLCanvasElement>('#arena')!;
        return JSON.stringify({
          phase: arena.dataset.phase, time: arena.dataset.time,
          playerX: arena.dataset.playerX, playerY: arena.dataset.playerY,
          workerX: arena.dataset.workerX, workerY: arena.dataset.workerY,
          playerAction: arena.dataset.playerAction, workerAction: arena.dataset.workerAction,
          playerReaction: arena.dataset.playerReaction, workerReaction: arena.dataset.workerReaction,
          playerContacts: arena.dataset.playerContacts, workerContacts: arena.dataset.workerContacts,
          playerGuard: arena.dataset.playerGuard,
          playerHp: document.querySelector('#player-hp')?.textContent,
          workerHp: document.querySelector('#worker-hp')?.textContent,
        });
      });
      snapshots.push(snapshot);
    };
    await take();
    await target.keyboard.down('d'); await target.clock.runFor(600); await target.keyboard.up('d'); await take();
    await target.keyboard.press('k'); await target.clock.runFor(320); await take();
    await target.keyboard.press('j'); await target.clock.runFor(400); await take();
    await target.keyboard.down('l'); await target.clock.runFor(420); await target.keyboard.up('l'); await take();
    await target.keyboard.press('s'); await target.keyboard.press('j'); await target.clock.runFor(320); await take();
    await target.locator('.arena-shell').screenshot({ path: info.outputPath(`${label}-ab-contact.png`) });
    return { snapshots, view: await camera(target) };
  };

  const second = await context.newPage();
  try {
    const on = await run(page, '&camera=1', 'camera-on');
    const off = await run(second, '&camera=0', 'camera-off');
    expect(on.view.enabled).toBe('on');
    expect(on.view.scale).toBeGreaterThan(1.05);
    expect(off.view).toEqual({ enabled: 'off', scale: 1, left: 0, top: 0 });
    // The fake clock can land one 1/120 tick apart between pages; the camera must not add any other difference.
    const tick = 1 / 120;
    expect(off.snapshots.length).toBe(on.snapshots.length);
    for (const [index, expected] of on.snapshots.entries()) {
      const a = JSON.parse(expected), b = JSON.parse(off.snapshots[index]!);
      for (const key of ['phase', 'playerAction', 'workerAction', 'playerReaction', 'workerReaction',
        'playerContacts', 'workerContacts', 'playerGuard', 'playerHp', 'workerHp']) expect(b[key], `${key} at ${index}`).toBe(a[key]);
      // Each separate runFor can land on a neighbouring frame, so the drift budget grows by one tick per segment.
      const drift = Math.abs(b.time - a.time);
      expect(drift, `time at ${index}`).toBeLessThanOrEqual(tick * (index + 2) + 1e-9);
      for (const key of ['playerX', 'playerY', 'workerX', 'workerY']) {
        expect(Math.abs(b[key] - a[key]), `${key} at ${index}`).toBeLessThanOrEqual(drift * 400 + 4);
      }
    }
  } finally {
    await second.close();
  }
});

test('the game host runs the same camera through real fights and keeps K.O. in screen space', async ({ page }, info) => {
  test.setTimeout(60_000);
  const origin = harness.previewBase;
  const duration = (id: string) => scenes.find(scene => scene.id === id)!.duration;
  await page.clock.install({ time: new Date('2026-12-02T08:00:00Z') });
  await page.goto(`${origin}/game.html`);
  await page.clock.pauseAt(new Date('2026-12-02T09:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#new-game').click();
  await skipIntro(page);
  await page.locator('#game-scene').waitFor();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'prologue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('prologue') + 500);
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'worker');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(duration('worker') + 500);
  const arena = page.locator('#arena');
  await expect(arena).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1800);
  await expect(arena).toHaveAttribute('data-phase', 'fighting');

  const start = await camera(page);
  expect(start.enabled).toBe('on');
  expect(start.scale).toBeGreaterThan(1.05);
  const timer = await page.locator('#timer').boundingBox();
  const shell = await page.locator('.arena-shell').boundingBox();

  for (let i = 0; i < 14 && await arena.getAttribute('data-phase') === 'fighting'; i++) await page.clock.runFor(2000);
  await expect(arena).toHaveAttribute('data-phase', 'ending');
  await page.clock.runFor(220);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${info.project.name}-game-fall-camera.png`) });
  const ending = await camera(page);
  expect(ending.enabled).toBe('on');
  for (let i = 0; i < 40 && await arena.getAttribute('data-ending') !== 'ko'; i++) await page.clock.runFor(50);
  await expect(arena).toHaveAttribute('data-ending', 'ko');
  await expect(page.locator('#ko-callout')).toBeVisible();
  expect(await page.locator('#timer').boundingBox()).toEqual(timer);
  expect(await page.locator('.arena-shell').boundingBox()).toEqual(shell);
  // The camera transform lives inside the canvas; the K.O. overlay and HUD stay ordinary DOM.
  expect(await arena.evaluate(canvas => getComputedStyle(canvas).transform)).toBe('none');
  const callout = (await page.locator('#ko-callout').boundingBox())!;
  expect(callout.height).toBeGreaterThan(0);
  await page.locator('.arena-shell').screenshot({ path: info.outputPath(`${info.project.name}-game-ko-camera.png`) });
});

test('controlled timeout probe pins the active chunk in the job timeline (#1001 evidence)', async ({ page }, info) => {
  // Temporary evidence probe for issue #1001: the stalled browser action hits the
  // per-test timeout while the chunk step that runs it stays visible as the active
  // group in the job step timeline, which survives a hard job cancellation. The
  // follow-up commit removes it before merge.
  test.skip(info.project.name !== 'desktop', 'the probe rides the desktop fight-camera group of shard 1 chunk 2');
  test.setTimeout(5_000);
  await page.evaluate(() => new Promise<'never'>(() => {
    window.addEventListener('resize', () => window.dispatchEvent(new Event('ci-timeout-probe')), { once: true });
  }));
});
