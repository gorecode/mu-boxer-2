import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { scenes } from '../src/scenes.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * #891 release evidence: the public Practice route answers held Back + Heavy by
 * keyboard and by real touch, and the public Story chapter CPU opens with a real
 * brick throw on Shopfront — the visible windup, the independent flight and a
 * facing guard defense captured on the actual Canvas.
 */
const shots = () => verificationDirectory(test.info(), 'issue-891');
const practice = `${harness.previewBase}/practice.html?renderScale=0.25`;
const game = `${harness.previewBase}/game.html?renderScale=0.25&lang=ru`;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string, target = arena(page)): Promise<string> => (await target.getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());

test.use({ video: 'off' });


async function canvasPng(page: Page): Promise<Buffer> {
  const data = await page.evaluate(() => document.querySelector<HTMLCanvasElement>('#arena')!.toDataURL('image/png'));
  return Buffer.from(data.split(',')[1]!, 'base64');
}

async function saveCanvas(page: Page, name: string): Promise<void> {
  writeFileSync(path.join(shots(), name), await canvasPng(page));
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
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-dummy=boxer]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy') !== 'boxer'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'boxer');
  await expect(setup).toBeVisible();
  await press(setup.locator('[data-mode=idle]'));
  for (let i = 0; i < 400 && await attr(page, 'free-dummy-mode') !== 'idle'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'idle');
  await expect(setup).toBeVisible();
  // The shared controls guide names the real held-Back + Heavy recipe for the Animator.
  await press(setup.locator('#practice-free-guide'));
  const guide = page.locator('#practice-free-guide-list');
  await expect(guide).toBeVisible();
  await expect(guide.locator('.combat-guide-row').filter({ hasText: 'БРОСОК КИРПИЧА' })).toContainText(input === 'tap' ? '← + СИЛЬНЫЙ' : '← + K');
  await press(setup.locator('#practice-free-guide'));
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await press(resume);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(80);
}

async function walkLeftForSpace(page: Page, target = 590): Promise<void> {
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 500 && await gap(page) < target; i++) await page.clock.runFor(30);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(120);
  expect(await gap(page)).toBeGreaterThanOrEqual(target - 1);
}

test('public Practice keyboard plays the Animator brick toss, captures the release flight and preserves the controls', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await openFreeAnimator(page, 'click');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await walkLeftForSpace(page);
  // The chord: held relative Back (A) with the Heavy press (K).
  await page.keyboard.down('KeyA');
  await page.clock.runFor(20);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(20);
  await page.keyboard.up('KeyK');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorBrickPocket');
  // The pocket-to-right-hand continuity: the covered pocket, the reveal and the
  // overhead windup cels play while the throw is staged.
  let windupPose = -1;
  for (let i = 0; i < 40; i++) {
    const pose = await attr(page, 'player-pose');
    if (['0', '1', '2', '3'].includes(pose) && Number(await attr(page, 'player-action-time')) > 0.1) {
      windupPose = Number(pose);
      await saveCanvas(page, 'practice-keyboard-windup-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots(), 'practice-keyboard-windup-1366x768-ru.png') });
      break;
    }
    await page.clock.runFor(10);
  }
  expect(windupPose, 'the staged windup shows a registered brick-pocket cel').toBeGreaterThanOrEqual(0);
  // The independent flight leaves the registered origin and travels on its own.
  let release: { x: number; age: number; playerX: number } | null = null;
  let flight: { x: number; age: number } | null = null;
  for (let i = 0; i < 120 && !flight; i++) {
    await page.clock.runFor(10);
    if (await attr(page, 'bricks') !== '1') continue;
    const sample = { x: await num(page, 'brick-x'), age: await num(page, 'brick-age') };
    release ??= { ...sample, playerX: await num(page, 'player-x') };
    if (sample.age > 0.15) flight = sample;
  }
  expect(release, 'the first sampled brick is still close to release').not.toBeNull();
  expect(release!.age).toBeLessThan(0.05);
  expect(flight, 'the brick flies independently of the thrower').not.toBeNull();
  const { launch, forwardSpeed } = combatData.brickToss;
  const launchX = release!.x - release!.age * forwardSpeed;
  // The HUD rounds position to a tenth and age to a millisecond.
  expect(Math.abs(launchX - (release!.playerX + launch.ahead)), 'the flight leaves the registered launch origin').toBeLessThan(1);
  expect(flight!.x).toBeGreaterThan(release!.x);
  expect(Math.abs(flight!.x - launchX - flight!.age * forwardSpeed), 'the brick travels at its own catalog speed').toBeLessThan(1);
  await saveCanvas(page, 'practice-keyboard-flight-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots(), 'practice-keyboard-flight-1366x768-ru.png') });
  await page.keyboard.up('KeyA');
  // The single swept contact resolves the shipped damage against the idle dummy.
  let resolved = false;
  for (let i = 0; i < 200 && !resolved; i++) {
    await page.clock.runFor(10);
    resolved = await attr(page, 'bricks') === '0' && (await hp(page, 'worker')) === 188;
  }
  expect(resolved, 'the brick lands one 12-damage contact').toBe(true);
  await saveCanvas(page, 'practice-keyboard-contact-1366x768-ru-canvas.png');
  for (let i = 0; i < 120 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(errors).toEqual([]);
});

test('public Practice touch holds Back and taps Heavy as two real fingers', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await settings(page, 'ru');
  await openFreeAnimator(page, 'tap');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  const control = (input: string) => page.locator(`.practice-page > .touch-controls [data-input="${input}"]`);
  for (const input of ['left', 'heavy']) {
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
  const held: { x: number; y: number; id: number }[] = [];
  let nextId = 1;
  const send = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const point = async (input: string) => {
    const box = await control(input).boundingBox();
    expect(box, `${input} has a box`).not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: nextId++ };
  };
  const press = async (input: string) => {
    const p = await point(input);
    await send('touchStart', [...held, p]);
    held.push(p);
    await page.clock.runFor(30);
  };
  const lift = async (id: number) => {
    const index = held.findIndex(entry => entry.id === id);
    if (index < 0) return;
    const [p] = held.splice(index, 1);
    await send('touchEnd', [p!]);
  };
  // Hold the touch Left direction to open a readable gap while staying on the panel.
  await press('left');
  for (let i = 0; i < 500 && await gap(page) < 580; i++) await page.clock.runFor(30);
  await lift(nextId - 1);
  await page.clock.runFor(120);
  expect(await gap(page)).toBeGreaterThanOrEqual(570);
  await press('left');
  await press('heavy');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorBrickPocket');
  let flying = false;
  for (let i = 0; i < 120 && !flying; i++) {
    await page.clock.runFor(10);
    flying = await attr(page, 'bricks') === '1';
  }
  expect(flying, 'the touch chord releases the independent flight').toBe(true);
  await page.screenshot({ path: path.join(shots(), 'practice-touch-flight-360x800-ru.png') });
  await lift(held.at(-1)!.id);
  await lift(held[0]!.id);
  await cdp.detach();
  for (let i = 0; i < 140 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(errors).toEqual([]);
});

test('the public Story chapter CPU opens with a real brick throw on Shopfront and the guard answers', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route and full-viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  // The weighted offensive decision draws its per-round seed from the host's
  // random source at the live round boundary (#931): the staged witness pins
  // the documented brick-first seed, so the spawn-range opener is the recorded
  // throw. Unrelated Math.random consumers on the page stay on the real source.
  await page.addInitScript(() => {
    const real = Math.random.bind(Math);
    let roundCalls = 0;
    Math.random = () => {
      if ((new Error().stack ?? '').includes('roundSeed')) {
        roundCalls += 1;
        if (roundCalls === 2) return 7 / 4294967296;
      }
      return real();
    };
  });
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
  // The CPU opens the spawn range with the brick: the windup is readable and
  // the facing guard is raised before the flight arrives.
  let started = false;
  for (let i = 0; i < 600 && !started; i++) {
    await page.clock.runFor(10);
    started = await attr(page, 'worker-action') === 'animatorBrickPocket';
  }
  expect(started, 'the production Story CPU chooses the brick throw').toBe(true);
  await page.keyboard.down('KeyL');
  let windup: { pose: string; time: number } | null = null;
  for (let i = 0; i < 60 && !windup; i++) {
    await page.clock.runFor(10);
    const pose = await attr(page, 'worker-pose');
    if (['1', '2', '3'].includes(pose)) {
      windup = { pose, time: Number(await attr(page, 'worker-action-time')) };
      await saveCanvas(page, 'story-cpu-brick-windup-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots(), 'story-cpu-brick-windup-1366x768-ru.png') });
    }
  }
  expect(windup, 'the pocket search, reveal and overhead windup cels are visible').not.toBeNull();
  expect(windup!.time, 'the defense is raised inside the readable windup').toBeLessThan(0.55);
  // The independent flight: the brick leaves the CPU's origin and travels on its own.
  let flight: { x: number; owner: string } | null = null;
  for (let i = 0; i < 120 && !flight; i++) {
    await page.clock.runFor(10);
    if (await attr(page, 'bricks') === '1' && Number(await attr(page, 'brick-age') || 0) > 0.1) {
      flight = { x: await num(page, 'brick-x'), owner: await attr(page, 'brick-owner') };
    }
  }
  expect(flight, 'the brick flies independently of the CPU').not.toBeNull();
  expect(flight!.owner, 'the flight belongs to the CPU seat').toBe('worker');
  await saveCanvas(page, 'story-cpu-brick-flight-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots(), 'story-cpu-brick-flight-1366x768-ru.png') });
  // The facing guard answers the arrival: no health damage.
  let resolved = false;
  for (let i = 0; i < 200 && !resolved; i++) {
    await page.clock.runFor(10);
    resolved = await attr(page, 'bricks') === '0';
  }
  expect(resolved, 'the flight resolves').toBe(true);
  expect(await hp(page, 'player'), 'the facing guard takes the throw without health damage').toBe(200);
  await saveCanvas(page, 'story-cpu-brick-blocked-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots(), 'story-cpu-brick-blocked-1366x768-ru.png') });
  await page.keyboard.up('KeyL');
  expect(errors).toEqual([]);
});
