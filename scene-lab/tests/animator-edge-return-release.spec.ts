import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { scenes } from '../src/scenes.ts';

/**
 * #896 release evidence: the public Practice route answers held Forward + Heavy
 * by real keyboard and by real touch from both legal starts, the shared guide
 * prints the chord, the public Story Shopfront CPU starts the edge return from
 * its own cornered corridor, and the real Canvas frames capture the departure
 * past the world edge, the vacant screen edge and the visible returning windup
 * at a wide and a narrow resolution.
 */
const shots = path.resolve(process.cwd(), '../docs/design/issue-896');
const practice = `${harness.previewBase}/practice.html?renderScale=0.25`;
const game = `${harness.previewBase}/game.html?renderScale=0.25&lang=ru`;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string, target = arena(page)): Promise<string> => (await target.getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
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

/** The Story staging runs the same named policy on the paced Warmup level: the CPU's own decisions are unchanged, only their cadence. */
async function storySettings(page: Page): Promise<void> {
  await page.addInitScript(() => localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'warmup', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: true },
  })));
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
  // The shared controls guide prints the real held Forward + Heavy recipe.
  await press(setup.locator('#practice-free-guide'));
  const guide = page.locator('#practice-free-guide-list');
  await expect(guide).toBeVisible();
  await expect(guide.locator('.combat-guide-row').filter({ hasText: 'ПРЫЖОК ЗА СПИНУ' }))
    .toContainText(input === 'tap' ? '→ + СИЛЬНЫЙ' : '→ + K');
  await press(setup.locator('#practice-free-guide'));
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await press(resume);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 10_000 });
  await page.clock.runFor(80);
}

/** Walks the Animator into its left launch band: the idle dummy keeps the landing inside the far wall. */
async function enterLaunchBand(page: Page): Promise<void> {
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 200 && await num(page, 'player-x') > 322; i++) await page.clock.runFor(20);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(60);
  const x = await num(page, 'player-x');
  expect(x, 'the launch band is reached').toBeLessThanOrEqual(335);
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

test('public Practice keyboard starts the edge return from the stance, shows the guide row and lands the strike behind the dummy', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await openFreeAnimator(page, 'click');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  await enterLaunchBand(page);
  const startHp = await hp(page, 'worker');
  await chord(page);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorEdgeReturn');
  const plan = { landing: (await num(page, 'worker-x')) + 215 };
  await saveCanvas(page, 'practice-keyboard-takeoff-1366x768-ru-canvas.png');
  await page.screenshot({ path: path.join(shots, 'practice-keyboard-takeoff-1366x768-ru.png') });
  let departed = false, vacant = false, windup = false, struck = false;
  for (let i = 0; i < 200; i++) {
    await page.clock.runFor(10);
    const action = await attr(page, 'player-action');
    if (action !== 'animatorEdgeReturn') break;
    const x = await num(page, 'player-x');
    const pose = await attr(page, 'player-pose');
    if (!departed && x < 0) {
      departed = true;
      await saveCanvas(page, 'practice-keyboard-past-edge-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'practice-keyboard-past-edge-1366x768-ru.png') });
    }
    if (departed && !vacant && x > 1600) {
      vacant = true;
      await saveCanvas(page, 'practice-keyboard-vacant-edge-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'practice-keyboard-vacant-edge-1366x768-ru.png') });
    }
    if (vacant && !windup && pose === '3' && x < 1600) {
      windup = true;
      await saveCanvas(page, 'practice-keyboard-windup-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'practice-keyboard-windup-1366x768-ru.png') });
    }
    // The practice host restores the dummy's vitals once the exchange settles,
    // so the single strike is observed while the flight is still live.
    if (await hp(page, 'worker') === startHp - 20) struck = true;
  }
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(departed, 'the departure carries the root past the world edge').toBe(true);
  expect(vacant, 'the hidden segment holds past the opposite world edge').toBe(true);
  expect(windup, 'the returning windup becomes visible on reentry').toBe(true);
  expect(struck, 'the one two-paw strike lands its damage inside the flight').toBe(true);
  expect(await num(page, 'player-x'), 'the landing sits behind the dummy\'s starting side').toBe(plan.landing);
  expect(await num(page, 'player-y'), 'the landing touches down').toBe(0);
  expect(errors).toEqual([]);
});

test('public Practice keyboard starts the same jump from the maintained crouch', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard and full-viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, 'ru');
  await openFreeAnimator(page, 'click');
  await enterLaunchBand(page);
  // The held Down settles the crouch; the same chord keeps it held and launches.
  await page.keyboard.down('KeyS');
  for (let i = 0; i < 60 && (await attr(page, 'player-pose')) !== '2'; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-pose')).toBe('2');
  const startHp = await hp(page, 'worker');
  await page.keyboard.down('KeyD');
  await page.clock.runFor(20);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(20);
  await page.keyboard.up('KeyK');
  await page.clock.runFor(10);
  await page.keyboard.up('KeyD');
  await page.keyboard.up('KeyS');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorEdgeReturn');
  let landed = false, struck = false, tookOff = false;
  for (let i = 0; i < 200; i++) {
    await page.clock.runFor(10);
    if ((await attr(page, 'player-action')) !== 'animatorEdgeReturn') { landed = true; break; }
    if (!tookOff && (await num(page, 'player-y')) > 100) {
      tookOff = true;
      await saveCanvas(page, 'practice-keyboard-crouch-takeoff-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'practice-keyboard-crouch-takeoff-1366x768-ru.png') });
    }
    if (await hp(page, 'worker') === startHp - 20) struck = true;
  }
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(landed, 'the crouched start completes the same flight').toBe(true);
  expect(tookOff, 'the crouched start leaves the ground').toBe(true);
  expect(await num(page, 'player-y'), 'the crouched start lands on the floor').toBe(0);
  expect(struck, 'the crouched start strikes once inside the flight').toBe(true);
  expect(errors).toEqual([]);
});

test('public Practice touch holds Forward and taps Heavy as real fingers', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await settings(page, 'ru');
  await openFreeAnimator(page, 'tap');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'animator');
  const control = (input: string) => page.locator(`.practice-page > .touch-controls [data-input="${input}"]`);
  for (const input of ['left', 'right', 'heavy']) {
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
  const center = async (input: string) => {
    const box = await control(input).boundingBox();
    expect(box, `${input} has a box`).not.toBeNull();
    return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2, id: nextId++ };
  };
  // Walk into the launch band with real held touches.
  for (let i = 0; i < 30 && await num(page, 'player-x') > 322; i++) {
    const p = await center('left');
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
    await page.clock.runFor(300);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(20);
  }
  expect(await num(page, 'player-x'), 'the touch walk reaches the launch band').toBeLessThanOrEqual(335);
  const startHp = await hp(page, 'worker');
  // The chord: one finger holds Forward, the second taps Heavy.
  const hold = await center('right');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [hold] });
  await page.clock.runFor(30);
  const tap = await center('heavy');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [hold, tap] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [hold] });
  await page.clock.runFor(10);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(arena(page)).toHaveAttribute('data-player-action', 'animatorEdgeReturn');
  await page.clock.runFor(90);
  await page.screenshot({ path: path.join(shots, 'practice-touch-edge-return-360x800-ru.png') });
  let struck = false;
  await cdp.detach();
  for (let i = 0; i < 160 && (await attr(page, 'player-action')) !== ''; i++) {
    if (await hp(page, 'worker') === startHp - 20) struck = true;
    await page.clock.runFor(20);
  }
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(struck, 'the touch chord lands the one strike inside the flight').toBe(true);
  expect(errors).toEqual([]);
});

test('the public Story Shopfront CPU starts the edge return from its own cornered corridor with a vacant edge and a visible reentry', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop story route and full-viewport evidence');
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await storySettings(page);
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
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'boxer');
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'animator');
  let fighting = false;
  for (let i = 0; i < 400 && !fighting; i++) {
    await page.clock.runFor(10);
    fighting = await attr(page, 'phase') === 'fighting';
  }
  expect(fighting, 'the Story fight reaches the fighting phase').toBe(true);

  // The player herds the CPU into its own back wall: close on foot behind a
  // threat-aware guard, jab to spend the CPU's stance and back it off, and hold
  // guard through every live CPU action. The corner squeeze ends with the CPU
  // inside its own launch band.
  let cornered = false;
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
  // The paced CPU (#899) cannot guard the fast jab, so the herding strikes are
  // rate-limited to their spacing job and the guard carries the staging. The
  // heavy buys the longest spent-action window, so each strike buys the CPU the
  // most retreat distance at the fewest landed contacts.
  let jabCooldown = 0;
  // The cornered CPU may take the authored escape mid-herding (#896, #899) and
  // re-approach; the budget covers several such cycles before the pin lands.
  for (let i = 0; i < 3600 && !cornered; i++) {
    const action = await attr(page, 'worker-action');
    const actionTime = await num(page, 'worker-action-time');
    const cpuLive = action !== '' && actionTime <= 0.5;
    const myAction = await attr(page, 'player-action');
    if (await attr(page, 'phase') !== 'fighting') {
      await setKeys(false, false);
      throw new Error(`the staging round ended before the corner: phase ${await attr(page, 'phase')}`);
    }
    jabCooldown = Math.max(0, jabCooldown - 1);
    if (cpuLive) {
      await setKeys(false, true);
    } else {
      const gap = Math.abs(await num(page, 'worker-x') - await num(page, 'player-x'));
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
    // An open-space return can start before the wall (#930). Finish that
    // flight, then keep herding until the CPU is at its own back wall.
    if (await attr(page, 'worker-action') === 'animatorEdgeReturn' && await num(page, 'worker-x') < 1265) {
      await setKeys(false, true);
      continue;
    }
    // The cornered escape still starts from the CPU's own back wall.
    cornered = (await attr(page, 'worker-action')) !== 'animatorEdgeReturn'
      && await num(page, 'worker-x') >= 1265;
  }
  await setKeys(false, false);
  await page.clock.runFor(40);
  expect(cornered, 'the CPU is squeezed into its own launch band').toBe(true);
  const guardHp = await hp(page, 'player');
  // The cornered player holds guard for the reentry strike that follows.
  await page.keyboard.down('KeyL');
  await page.clock.runFor(60);
  await expect(page.locator('#player-guard')).toBeVisible();

  let started = false, departed = false, vacant = false, narrow = false, windup = false, blocked = false;
  for (let i = 0; i < 800; i++) {
    await page.clock.runFor(4);
    const action = await attr(page, 'worker-action');
    if (action !== 'animatorEdgeReturn') continue;
    if (!started) {
      started = true;
      await saveCanvas(page, 'story-cpu-takeoff-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'story-cpu-takeoff-1366x768-ru.png') });
    }
    const x = await num(page, 'worker-x');
    const pose = await attr(page, 'worker-pose');
    if (!departed && x > 1600) {
      departed = true;
      vacant = true;
      await saveCanvas(page, 'story-cpu-vacant-edge-1366x768-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'story-cpu-vacant-edge-1366x768-ru.png') });
    }
    // The supported narrow resolution captures the visible return mid-flight:
    // the returning windup only counts once the reentering body has crossed
    // into the arena proper — the mirrored flight's landing distance places
    // that stretch anywhere along its authored arc.
    if (departed && !narrow && x > 1600) {
      await page.setViewportSize({ width: 844, height: 390 });
      narrow = true;
      await page.clock.runFor(10);
    }
    if (narrow && !windup && pose === '3' && x < 1600 && x > 260) {
      windup = true;
      await saveCanvas(page, 'story-cpu-windup-844x390-ru-canvas.png');
      await page.screenshot({ path: path.join(shots, 'story-cpu-windup-844x390-ru.png') });
    }
    if (windup && !blocked) {
      const hpNow = await hp(page, 'player');
      if (hpNow < guardHp) break;
      if (Number(await page.locator('#player-guard').getAttribute('aria-valuenow')) < 100 && pose === '4') {
        blocked = true;
        await saveCanvas(page, 'story-cpu-guard-contact-844x390-ru-canvas.png');
        await page.screenshot({ path: path.join(shots, 'story-cpu-guard-contact-844x390-ru.png') });
      }
    }
    if (blocked && (await num(page, 'worker-y')) === 0 && (await attr(page, 'worker-pose')) !== '4') break;
  }
  expect(started, 'the named Story CPU starts the edge return by itself').toBe(true);
  expect(vacant, 'the CPU departure leaves the visible edge vacant').toBe(true);
  expect(narrow, 'the narrow supported resolution captured the flight').toBe(true);
  expect(windup, 'the returning windup is visible on reentry at the narrow size').toBe(true);
  expect(blocked, 'the held guard takes the reentry strike without health damage').toBe(true);
  expect(await hp(page, 'player'), 'the guard keeps the health').toBe(guardHp);
  for (let i = 0; i < 200 && (await attr(page, 'worker-action')) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-worker-action', '');
  expect(await num(page, 'worker-y'), 'the CPU lands planted').toBe(0);
  expect(errors).toEqual([]);
});
