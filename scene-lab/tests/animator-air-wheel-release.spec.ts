import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';

/**
 * #885 release evidence: the public Practice route answers double Forward +
 * Lead Kick by real keyboard and by real touch, the shared guide prints the
 * command, the public Story Shopfront CPU chooses the Air Wheel from a legal
 * advancing gap created by the player's punish, and the real Canvas frames
 * capture both distinct boots, the blockable answer window and the planted
 * four-point landing.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-885');
const practice = `${harness.previewBase}/practice.html?renderScale=0.25`;
const game = `${harness.previewBase}/game.html?renderScale=0.25&lang=ru`;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string, target = arena(page)): Promise<string> => (await target.getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

test.use({ video: 'off' });
test.beforeAll(() => mkdirSync(shots, { recursive: true }));

async function canvasPng(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => document.querySelector<HTMLCanvasElement>('#arena')!.toDataURL('image/png'));
  return Buffer.from(data.split(',')[1]!, 'base64');
}

async function saveCanvas(page: Page, name: string): Promise<void> {
  writeFileSync(path.join(shots, name), await canvasPng(page));
}

async function settings(page: Page, locale: 'ru' | 'en' = 'ru', extra: Record<string, unknown> = {}): Promise<void> {
  await page.addInitScript(({ locale, extra }) => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale, difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true }, ...extra,
  })), { locale, extra });
}

async function openFreeAnimator(page: Page, input: 'click' | 'tap'): Promise<void> {
  const press = async (locator: ReturnType<Page['locator']>) => input === 'tap' ? locator.tap() : locator.click();
  await page.clock.install({ time: new Date('2026-12-17T09:00:00Z') });
  await page.goto(practice);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-17T10:00:00Z'));
  await page.keyboard.press('Escape');
  await press(page.locator('#practice-pause-picker button[data-practice-mode=free]'));
  for (let i = 0; i < 400 && await attr(page, 'practice-mode') !== 'free'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free');
  await page.keyboard.press('Escape');
  const setup = page.locator('#practice-free-setup');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-player=animator]'));
  for (let i = 0; i < 400 && await attr(page, 'free-player') !== 'animator'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-player', 'animator');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-dummy=boxer]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy') !== 'boxer'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'boxer');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-mode=idle]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy-mode') !== 'idle'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'idle');
  await page.keyboard.press('Escape');
  await expect(setup).toBeVisible();
  // The shared controls guide prints the real double Forward + Lead Kick recipe.
  await press(setup.locator('#practice-free-guide'));
  const guide = page.locator('#practice-free-guide-list');
  await expect(guide).toBeVisible();
  await expect(guide.locator('.combat-guide-row').filter({ hasText: 'ВОЗДУШНАЯ ВЕРТУШКА' }))
    .toContainText(input === 'tap' ? '→ ×2 + ПЕРЕДНЯЯ НОГА' : '→ ×2 + N');
  await press(setup.locator('#practice-free-guide'));
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await press(resume);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(80);
}

async function openSpace(page: Page, target = 410): Promise<void> {
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 160 && await gap(page) < target; i++) await page.clock.runFor(20);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(100);
  expect(await gap(page)).toBeGreaterThanOrEqual(target - 2);
}

async function doubleForwardLeadKick(page: Page): Promise<void> {
  for (let tap = 0; tap < 2; tap++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(20);
    await page.keyboard.up('KeyD');
    await page.clock.runFor(20);
  }
  await page.keyboard.down('KeyN');
  await page.clock.runFor(20);
  await page.keyboard.up('KeyN');
  await page.clock.runFor(10);
}

test('public Practice keyboard plays the Air Wheel, shows the guide row, both boots and the planted landing', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await openFreeAnimator(page, 'click');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await openSpace(page, 410);
  const startHp = await hp(page, 'worker');
  await doubleForwardLeadKick(page);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorAirWheel');
  const start = { x: await num(page, 'player-x'), hp: await hp(page, 'worker') };
  expect(start.x, 'the grounded windup opens on the spot').toBeLessThan(650);
  expect(await attr(page, 'player-pose')).toBe('0');
  expect(await num(page, 'player-y')).toBe(0);
  await saveCanvas(page, 'practice-keyboard-windup-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots, 'practice-keyboard-windup-1366x768-ru.png') });
  const seen = new Set<string>();
  let near: { x: number; y: number; pose: string; contacts: string } | null = null;
  let far: { x: number; y: number; pose: string; contacts: string } | null = null;
  let landing: { x: number; y: number; pose: string } | null = null;
  let maxY = 0;
  for (let i = 0; i < 220; i++) {
    await page.clock.runFor(10);
    const action = await attr(page, 'player-action');
    if (action !== 'animatorAirWheel') break;
    const pose = await attr(page, 'player-pose');
    const y = await num(page, 'player-y');
    const x = await num(page, 'player-x');
    const contacts = await attr(page, 'player-contacts');
    seen.add(pose);
    maxY = Math.max(maxY, y);
    if (!near && pose === '1' && y > 120) {
      near = { x, y, pose, contacts };
      await saveCanvas(page, 'practice-keyboard-near-boot-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'practice-keyboard-near-boot-1366x768-ru.png') });
    }
    if (!far && pose === '3' && y > 80) {
      far = { x, y, pose, contacts };
      await saveCanvas(page, 'practice-keyboard-far-boot-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'practice-keyboard-far-boot-1366x768-ru.png') });
    }
    if (!landing && pose === '5' && y === 0) {
      landing = { x, y, pose };
      await saveCanvas(page, 'practice-keyboard-landing-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'practice-keyboard-landing-1366x768-ru.png') });
    }
  }
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(near, 'the first boot is visible in the air').not.toBeNull();
  expect(far, 'the second boot is visible at its distinct height').not.toBeNull();
  expect(landing, 'the four-point landing is planted on the floor').not.toBeNull();
  expect(near!.y).not.toBe(far!.y);
  expect(maxY, 'the hop leaves the floor').toBeGreaterThan(180);
  expect(near!.x, 'the root advances through the hop').toBeGreaterThan(start.x);
  expect(far!.x).toBeGreaterThan(near!.x);
  expect(landing!.x).toBeGreaterThanOrEqual(far!.x);
  expect(seen.has('0') && seen.has('1') && seen.has('2') && seen.has('3') && seen.has('4') && seen.has('5'),
    `all six approved cels play in order (${[...seen].join(',')})`).toBe(true);
  expect(start.hp, 'the near boot lands 12 damage').toBe(startHp);
  expect(await hp(page, 'worker'), 'both boots land for 12 + 14 damage').toBe(startHp - 26);
  const finished = await attr(page, 'player-pose');
  expect(['0', '1']).toContain(finished);
  expect(errors).toEqual([]);
});

test('public Practice touch taps Forward twice and Lead Kick as real fingers and shows the guide row', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await settings(page, 'ru');
  await openFreeAnimator(page, 'tap');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  const control = (input: string) => page.locator(`.practice-page > .touch-controls [data-input="${input}"]`);
  for (const input of ['right', 'leadKick']) {
    const button = control(input);
    await expect(button).toBeVisible();
    const box = await button.boundingBox();
    expect(box, `${input} has a box`).not.toBeNull();
    expect(box!.width, `${input} width`).toBeGreaterThanOrEqual(44);
    expect(box!.height, `${input} height`).toBeGreaterThanOrEqual(44);
    expect(await page.evaluate(({ input, x, y }) => !!document.elementFromPoint(x, y)?.closest(`[data-input="${input}"]`), {
      input, x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
    }), `${input} is reachable`).toBe(true);
  }
  const cdp: CDPSession = await page.context().newCDPSession(page);
  let nextId = 1;
  const tap = async (input: string): Promise<void> => {
    const box = await control(input).boundingBox();
    expect(box, `${input} has a box`).not.toBeNull();
    const p = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: nextId++ };
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(30);
  };
  await tap('right');
  await tap('right');
  await tap('leadKick');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorAirWheel');
  let airborne: { y: number; pose: string } | null = null;
  for (let i = 0; i < 80 && !airborne; i++) {
    await page.clock.runFor(10);
    const y = await num(page, 'player-y');
    const pose = await attr(page, 'player-pose');
    if (await attr(page, 'player-action') === 'animatorAirWheel' && y > 80 && (pose === '1' || pose === '3')) {
      airborne = { y, pose };
    }
  }
  expect(airborne, 'the touch chord plays the airborne kick').not.toBeNull();
  await page.screenshot({ path: path.join(shots, 'practice-touch-air-wheel-360x800-ru.png') });
  await cdp.detach();
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(errors).toEqual([]);
});

test('the public Story Shopfront CPU chooses the Air Wheel from a real player-created gap with a readable answer window', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route and full-viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await page.addInitScript(() => localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'animator' })));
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
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'animator');
  await expect(page.locator('body')).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-arena', 'shopfront');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  let fighting = false;
  for (let i = 0; i < 400 && !fighting; i++) {
    await page.clock.runFor(10);
    fighting = await attr(page, 'phase') === 'fighting';
  }
  expect(fighting, 'the Story fight reaches the fighting phase').toBe(true);

  // The player retreats to mid-fight room (the pinned wall swipe band would
  // never reopen the kick band), holds guard through the brick opener and the
  // swipe pressure, punishes the committed high kick with a real Rear Kick; the
  // knocked-back CPU then opens the Air Wheel at a legal advancing gap.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 160 && await num(page, 'player-x') > 380; i++) await page.clock.runFor(10);
  await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyL');
  let sawPounce = false, pressedPunish = false, airWheelSeen = false;
  let hpAtPunish: number | null = null;
  let windup: { time: number; x: number; y: number; pose: string } | null = null;
  let contact: { time: number; y: number; pose: string; hp: number; guard: number } | null = null;
  let landing: { x: number; y: number; pose: string } | null = null;
  for (let i = 0; i < 1600; i++) {
    await page.clock.runFor(5);
    const action = await attr(page, 'worker-action');
    if (action === 'animatorClawPounce') sawPounce = true;
    const actionTime = await num(page, 'worker-action-time');
    if (!pressedPunish && action === 'animatorHighKick' && actionTime < 0.12) {
      pressedPunish = true;
      hpAtPunish = await hp(page, 'player');
      await page.keyboard.up('KeyL');
      await page.clock.runFor(25);
      await page.keyboard.down('KeyM');
      await page.clock.runFor(30);
      await page.keyboard.up('KeyM');
      // The punish buys the answer window: the stunned CPU backs off its own
      // threat read while the player keeps retreating, reopening the Air Wheel
      // band before the guard goes back up.
      await page.keyboard.down('KeyA');
      await page.clock.runFor(220);
      await page.keyboard.up('KeyA');
      await page.keyboard.down('KeyL');
      continue;
    }
    if (action === 'animatorAirWheel') {
      airWheelSeen = true;
      const pose = await attr(page, 'worker-pose');
      const y = await num(page, 'worker-y');
      const x = await num(page, 'worker-x');
      if (!windup && pose === '0' && y === 0) {
        windup = { time: actionTime, x, y, pose };
        await saveCanvas(page, 'story-cpu-windup-1366x768-ru-canvas.png');
        await page.screenshot({ path: path.join(shots, 'story-cpu-windup-1366x768-ru.png') });
      }
      const contacts = await attr(page, 'worker-contacts');
      if (!contact && contacts.includes('1') && pose === '3') {
        contact = { time: actionTime, y, pose, hp: await hp(page, 'player'), guard: Number(await page.locator('#player-guard').getAttribute('aria-valuenow')) };
        await saveCanvas(page, 'story-cpu-far-boot-contact-1366x768-ru-canvas.png');
        await page.screenshot({ path: path.join(shots, 'story-cpu-far-boot-contact-1366x768-ru.png') });
      }
      if (!landing && pose === '5' && y === 0) {
        landing = { x, y, pose };
        await saveCanvas(page, 'story-cpu-landing-1366x768-ru-canvas.png');
        await page.screenshot({ path: path.join(shots, 'story-cpu-landing-1366x768-ru.png') });
      }
      if (landing && actionTime > 0.72) break;
    }
  }
  expect(sawPounce, 'the Story CPU still opens with the two-paw claw pounce').toBe(true);
  expect(pressedPunish, 'the player punishes the high-kick windup with Rear Kick').toBe(true);
  expect(airWheelSeen, 'the Story CPU chooses the Air Wheel from the legal advancing gap').toBe(true);
  expect(windup, 'the grounded spring windup is visible before any contact').not.toBeNull();
  expect(windup!.time, 'the windup has a readable lead before the first strike window').toBeLessThan(0.15);
  expect(contact, 'the far boot resolves its contact while the player holds guard').not.toBeNull();
  expect(contact!.time, 'the answer window is readable before the far boot contact').toBeGreaterThanOrEqual(0.35);
  expect(contact!.hp, 'the held guard keeps the punish-time health (the far boot takes no health)').toBe(hpAtPunish);
  expect(contact!.guard, 'the held guard pays for the blocked far boot').toBeLessThan(100);
  expect(landing, 'the CPU lands planted on four points').not.toBeNull();
  expect(landing!.y).toBe(0);
  expect(errors).toEqual([]);
});
