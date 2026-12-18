import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';

/**
 * #930 Chromium evidence: public Practice starts the edge return from the
 * open middle, the named Story CPU jumps from outside the former corner
 * bands and still escapes the corner, and a held guard answers the reentry
 * at a wide and a narrow resolution.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-930');
const practice = `${harness.previewBase}/practice.html?renderScale=0.25`;
const game = `${harness.previewBase}/game.html?renderScale=0.25&lang=ru`;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string, target = arena(page)): Promise<string> => (await target.getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

async function settings(page: Page, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  await page.addInitScript(({ locale }) => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })), { locale });
}

async function storySettings(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'warmup', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
}

async function openFreeAnimator(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-17T09:00:00Z') });
  await page.goto(practice);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-17T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  for (let i = 0; i < 400 && await attr(page, 'practice-mode') !== 'free'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await page.keyboard.press('Escape');
  const setup = page.locator('#practice-free-setup');
  await expect(setup).toBeVisible();
  await setup.locator('[data-player=animator]').click();
  for (let i = 0; i < 400 && await attr(page, 'free-player') !== 'animator'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-player', 'animator');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-dummy=boxer]').click();
  for (let i = 0; i < 400 && await attr(page, 'free-dummy') !== 'boxer'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'boxer');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await setup.locator('[data-mode=idle]').click();
  for (let i = 0; i < 400 && await attr(page, 'free-dummy-mode') !== 'idle'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'idle');
  await page.keyboard.press('Escape');
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await resume.click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(80);
}

async function chord(page: Page): Promise<void> {
  await page.keyboard.down('KeyD');
  await page.clock.runFor(20);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(20);
  await page.keyboard.up('KeyK');
  await page.clock.runFor(10);
  await page.keyboard.up('KeyD');
}

/** Pin the documented brick-first Story seed (#931) so the open-space return can follow that opener. */
async function pinRoundSeed(page: Page, seed: number): Promise<void> {
  await page.addInitScript(seedValue => {
    const real = Math.random.bind(Math);
    let roundCalls = 0;
    Math.random = () => {
      if ((new Error().stack ?? '').includes('roundSeed')) {
        roundCalls += 1;
        if (roundCalls === 2) return seedValue / 4294967296;
      }
      return real();
    };
  }, seed);
}

async function openStoryFight(page: Page): Promise<void> {
  await page.clock.install({ time: new Date('2026-12-17T09:00:00Z') });
  await page.goto(game);
  await page.clock.pauseAt(new Date('2026-12-17T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  const cutscene = page.locator('#game-scene');
  await expect(cutscene).toHaveAttribute('data-scene', 'animator');
  await expect(cutscene).toHaveAttribute('data-load', 'ready');
  await page.clock.runFor(scenes.find(scene => scene.id === 'animator')!.duration + 500);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  let fighting = false;
  for (let i = 0; i < 400 && !fighting; i++) {
    await page.clock.runFor(10);
    fighting = await attr(page, 'phase') === 'fighting';
  }
  expect(fighting, 'the Story fight reaches the fighting phase').toBe(true);
}

test('public Practice keyboard starts the edge return from the open middle and a held guard answers the reentry', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await openFreeAnimator(page);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  const startX = await num(page, 'player-x');
  expect(startX, 'the Practice start sits outside the former left launch band').toBeGreaterThan(335);
  expect(startX, 'the Practice start sits outside the former right launch band').toBeLessThan(1265);
  await page.screenshot({ path: path.join(shots, 'practice-open-ready-1366x768-ru.png') });
  await chord(page);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorEdgeReturn');
  await page.screenshot({ path: path.join(shots, 'practice-open-takeoff-1366x768-ru.png') });
  let departed = false, windup = false;
  for (let i = 0; i < 200; i++) {
    await page.clock.runFor(10);
    const action = await attr(page, 'player-action');
    if (action !== 'animatorEdgeReturn') break;
    const x = await num(page, 'player-x');
    const pose = await attr(page, 'player-pose');
    if (!departed && (x < 0 || x > 1600)) {
      departed = true;
      await page.screenshot({ path: path.join(shots, 'practice-open-past-edge-1366x768-ru.png') });
    }
    if (departed && !windup && pose === '3' && x > 0 && x < 1600) {
      windup = true;
      await page.setViewportSize({ width: 844, height: 390 });
      await page.clock.runFor(10);
      await page.screenshot({ path: path.join(shots, 'practice-open-windup-844x390-ru.png') });
    }
  }
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(departed, 'the open-space departure carries the root past a world edge').toBe(true);
  expect(windup, 'the returning windup is visible on reentry').toBe(true);
  expect(await num(page, 'player-y'), 'the open-space landing touches down').toBe(0);
  expect(errors).toEqual([]);
});

test('the public Story Shopfront CPU starts the edge return outside the former launch bands', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route and full-viewport evidence');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await storySettings(page);
  await pinRoundSeed(page, 7);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'animator' })));
  await openStoryFight(page);
  // The spawn landing sits on the left wall after the brick push, so the
  // Boxer steps just far enough right for a legal corridor while the gap
  // stays beyond the advancing hop and pounce bands. Seed 7 opens with the
  // brick and then draws the open-space return (#930, #931).
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 200 && await num(page, 'player-x') < 540; i++) await page.clock.runFor(20);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(40);
  expect(await num(page, 'player-x'), 'the Boxer stands far enough right for a legal landing').toBeGreaterThan(500);
  expect(await num(page, 'player-x'), 'the Boxer stays outside the advancing hop band').toBeLessThan(580);
  let started = false, launchX = 0, departed = false, windup = false, blocked = false;
  let guardHp = 0, groundedX = await num(page, 'worker-x');
  await page.keyboard.down('KeyL');
  for (let i = 0; i < 9000 && !(started && windup && blocked); i++) {
    await page.clock.runFor(10);
    if (await attr(page, 'phase') !== 'fighting') {
      throw new Error(`the open-space Story round ended early: phase ${await attr(page, 'phase')}`);
    }
    const action = await attr(page, 'worker-action');
    const x = await num(page, 'worker-x');
    if (action !== 'animatorEdgeReturn') {
      if (x >= 215 && x <= 1385) groundedX = x;
      continue;
    }
    if (!started) {
      started = true;
      launchX = groundedX;
      guardHp = await hp(page, 'player');
      await page.screenshot({ path: path.join(shots, 'story-cpu-open-takeoff-1366x768-ru.png') });
    }
    if (!departed && (x < 0 || x > 1600)) {
      departed = true;
      await page.screenshot({ path: path.join(shots, 'story-cpu-open-vacant-edge-1366x768-ru.png') });
    }
    const pose = await attr(page, 'worker-pose');
    if (departed && !windup && pose === '3' && x > 0 && x < 1600) {
      windup = true;
      await page.setViewportSize({ width: 844, height: 390 });
      await page.clock.runFor(10);
      await page.screenshot({ path: path.join(shots, 'story-cpu-open-windup-844x390-ru.png') });
    }
    if (windup && !blocked) {
      if (await hp(page, 'player') < guardHp) break;
      if (Number(await page.locator('#player-guard').getAttribute('aria-valuenow')) < 100 && pose === '4') {
        blocked = true;
        await page.screenshot({ path: path.join(shots, 'story-cpu-open-guard-844x390-ru.png') });
      }
    }
  }
  await page.keyboard.up('KeyL');
  expect(started, 'the named Story CPU starts the edge return by itself').toBe(true);
  expect(launchX, 'the Story launch sits outside the former left band').toBeGreaterThan(335);
  expect(launchX, 'the Story launch sits outside the former right band').toBeLessThan(1265);
  expect(departed, 'the CPU departure leaves a world edge').toBe(true);
  expect(windup, 'the returning windup is visible on reentry').toBe(true);
  expect(blocked, 'the held guard takes the reentry strike without health damage').toBe(true);
  expect(await hp(page, 'player'), 'the guard keeps the health').toBe(guardHp);
  expect(errors).toEqual([]);
});

test('the public Story Shopfront CPU still escapes from its own corner', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route and full-viewport evidence');
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await storySettings(page);
  await page.addInitScript(() => localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'animator' })));
  await openStoryFight(page);

  let walkDown = false, guardDown = false;
  const setKeys = async (walk: boolean, guard: boolean): Promise<void> => {
    if (walk !== walkDown) {
      if (walkDown) await page.keyboard.up('KeyD'); else await page.keyboard.down('KeyD');
      walkDown = walk;
    }
    if (guard !== guardDown) {
      if (guardDown) await page.keyboard.up('KeyL'); else await page.keyboard.down('KeyL');
      guardDown = guard;
    }
  };
  let jabCooldown = 0;
  let escaped = false, launchX = 0;
  for (let i = 0; i < 3600 && !escaped; i++) {
    const action = await attr(page, 'worker-action');
    const actionTime = await num(page, 'worker-action-time');
    const cpuLive = action !== '' && actionTime <= 0.5;
    const myAction = await attr(page, 'player-action');
    const workerX = await num(page, 'worker-x');
    if (await attr(page, 'phase') !== 'fighting') {
      await setKeys(false, false);
      throw new Error(`the corner staging round ended early: phase ${await attr(page, 'phase')}`);
    }
    if (action === 'animatorEdgeReturn' && workerX >= 1265) {
      escaped = true;
      launchX = workerX;
      await setKeys(false, true);
      await page.screenshot({ path: path.join(shots, 'story-cpu-corner-takeoff-1366x768-ru.png') });
      break;
    }
    jabCooldown = Math.max(0, jabCooldown - 1);
    if (cpuLive || action === 'animatorEdgeReturn') {
      await setKeys(false, true);
    } else {
      const gap = Math.abs(workerX - await num(page, 'player-x'));
      if (gap > 250 && myAction === '') {
        await setKeys(true, false);
      } else if (gap <= 250 && myAction === '' && jabCooldown === 0) {
        await setKeys(false, false);
        await page.keyboard.press('KeyK');
        jabCooldown = 160;
        await page.clock.runFor(30);
        await setKeys(false, true);
      } else {
        await setKeys(false, true);
      }
    }
    await page.clock.runFor(10);
  }
  await setKeys(false, false);
  expect(escaped, 'the cornered Story CPU still takes the escape').toBe(true);
  expect(launchX, 'the corner launch sits in the right wall band').toBeGreaterThanOrEqual(1265);
  expect(errors).toEqual([]);
});
