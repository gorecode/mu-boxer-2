import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The standing far-hand light straight «Ответный прямой» (#1052) on the real
 * DEV surfaces: two fresh Light presses on the stand alternate the registered
 * near-hand and far-hand clips, matching each recorded side to its visible
 * pose at the gameplay camera; the training dummy witnesses a clean hit, a
 * held standing guard, a far whiff and a usable recovery. The remappable
 * keyboard, an API-emulated pad and the DEV touch panel drive the same shared
 * route; Retry resets the pair; the guide and Animation Viewer list both
 * straights and mirror the far clip to the opposite facing. The staged public
 * pickers, Story queue and named CPU policy stay their own tasks (#1042, #1050).
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1052');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, light: string[] = ['KeyJ']): Promise<void> => page.addInitScript(({ light }) => {
  localStorage.setItem('mu-boxer.settings', JSON.stringify({
    version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
    dev: { showHitboxes: false, combatCameraEnabled: false },
    controls: { keyboard: { p1: { light } } },
  }));
}, { light }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, light: string[] = ['KeyJ']): Promise<void> {
  await settings(page, light);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-22T10:00:00Z'));
}

async function launch(page: Page): Promise<void> {
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
}

/** Enables the stand's training mode (a separate training fight) with the dummy mode applied live. */
async function setDummy(page: Page, value: 'idle' | 'guard'): Promise<void> {
  const apply = (): Promise<void> => page.locator('#training-dummy').evaluate((select, value) => {
    const element = select as HTMLSelectElement;
    element.value = value;
    element.dispatchEvent(new Event('change'));
  }, value);
  const checked = await page.locator('#training-mode').isChecked();
  if (checked) {
    await apply();
  } else {
    // The mode's own reset applies the select's current value.
    await page.locator('#training-dummy').evaluate((select, value) => { (select as HTMLSelectElement).value = value; }, value);
    await page.locator('#training-mode').check();
    await page.clock.runFor(1800);
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await arena(page).focus();
  }
  await page.clock.runFor(120);
}

async function walkTo(page: Page, key: string, stop: number, closer = true): Promise<void> {
  await page.keyboard.down(key);
  for (let i = 0; i < 600 && (closer ? await gap(page) > stop : await gap(page) < stop); i++) await page.clock.runFor(40);
  await page.keyboard.up(key);
  await page.clock.runFor(200);
}

/** Walks P1 by real keyboard holds to the chosen standing gap, in either direction. */
async function reachGap(page: Page, target: number): Promise<void> {
  if (Math.abs(await gap(page) - target) > 6) {
    const key = await gap(page) > target ? 'KeyD' : 'KeyA';
    await page.keyboard.down(key);
    for (let i = 0; i < 600; i++) {
      const current = await gap(page);
      if (key === 'KeyD' ? current <= target : current >= target) break;
      await page.clock.runFor(20);
    }
    await page.keyboard.up(key);
  }
  await page.clock.runFor(220);
  expect(Math.abs(await gap(page) - target), `P1 stands near the ${target}px gap`).toBeLessThanOrEqual(12);
}

async function tapLight(page: Page, code = 'KeyJ'): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(30);
  await page.keyboard.up(code);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(20);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 160 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string): Promise<void> {
  for (let i = 0; i < 90; i++) {
    if (await attr(page, `${seat}-cel`) === phase) {
      await page.locator('.arena-shell').screenshot({ path: path.join(shots, name) });
      return;
    }
    await page.clock.runFor(6);
  }
  throw new Error(`the ${phase} cel never showed for the shot ${name}`);
}

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
  };
}

/** One API-emulated standard-mapping pad; Light sits on button 0. */
async function connectPad(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const make = (id: string, index: number) => ({
      id, index, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = [make('Xbox Wireless Controller', 0)];
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => pads.filter(pad => pad.connected),
    });
    (window as unknown as PadsWindow).__pads = {
      setButton(slot, index, pressed) {
        const pad = pads[slot]!;
        pad.buttons[index] = { pressed, touched: pressed, value: pressed ? 1 : 0 };
        pad.timestamp += 1;
      },
      connect(slot, connected) {
        pads[slot]!.connected = connected;
      },
    };
  });
}

/** Wakes the pad reader: the poll that first sees the controller adopts it and swallows that press. */
async function wakePad(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3 && !(await page.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, true); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, false); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  expect(await page.locator('#gamepad-state').innerText(), 'the emulated pad is chosen by the reader').toContain('ГОТОВ');
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
}

async function padLight(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, true); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, false); });
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('two fresh Light presses alternate the near and far straights with their visible poses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'bandit');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await walkTo(page, 'KeyD', 140);
  expect(await gap(page), 'the walk stops inside the near straight reach').toBeLessThan(160);

  const hp0 = await hpNow(page, 'worker');
  // First fresh press: the shared selector starts on the near slot and draws
  // the registered near-hand clip.
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditNearStraight');
  await celShot(page, 'player', 'active', 'round-near-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-pose'), 'the near contact draws the near-straight cel').toBe('2');
  expect(await attr(page, 'player-contacts'), 'the clean near contact resolves').toContain('0');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the near straight takes exactly one light hit').toBe(hp0 - 9);

  // Second fresh press after the recovery: the shared selector hands it to the
  // far slot and draws the distinct registered far-hand clip. The far-only gap
  // clears the near reach and leaves the extended far sleeve visible at contact.
  await page.clock.runFor(120);
  await reachGap(page, 210);
  expect(await gap(page), 'the walk sits in the far-only reach band').toBeGreaterThan(175);
  const rootX = Number(await attr(page, 'player-x'));
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditFarStraight');
  await celShot(page, 'player', 'windup', 'far-straight-windup-p1-1366x768-ru.png');
  await celShot(page, 'player', 'active', 'far-straight-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-action'), 'the second press stays on the far-hand straight').toBe('banditFarStraight');
  expect(await attr(page, 'player-pose'), 'the far contact draws the far-straight cel').toBe('2');
  expect(await attr(page, 'player-contacts'), 'the clean far contact resolves').toContain('0');
  expect(Number(await attr(page, 'player-x')), 'the far straight keeps the planted root').toBe(rootX);
  await celShot(page, 'player', 'recovery', 'far-straight-recovery-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the second fresh press takes exactly one more light hit').toBe(hp0 - 18);
  expect(['0', '1'], 'the far straight settles back into an idle cel').toContain(await attr(page, 'player-pose'));
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'far-straight-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the standing guard holds the far straight and a far whiff leaves a usable recovery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  // The first press goes to the near slot; the second fresh press draws the far
  // straight against the same held standing guard.
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the standing guard holds the near straight without health damage').toBe(hp0);
  await page.clock.runFor(120);
  await reachGap(page, 210);
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditFarStraight');
  await celShot(page, 'player', 'active', 'far-straight-guard-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the standing guard holds the far straight without health damage').toBe(hp0);

  await setDummy(page, 'idle');
  await page.clock.runFor(400);
  // Retreat beyond the far straight reach; spend the near slot with a harmless
  // whiff, then record the far-hand whiff.
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the far straight reach').toBeGreaterThan(260);
  const farHp = await hpNow(page, 'worker');
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditFarStraight');
  await celShot(page, 'player', 'active', 'far-straight-whiff-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'far-straight-whiff-arena-p1-1366x768-ru.png') });
  // The recovery is usable: walking back in and pressing twice lands the full
  // alternating pair again, scoring exactly one light hit per press.
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditFarStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the recovered far straight lands its own single contact').toBe(farHp - 18);
  expect(errors).toEqual([]);
});

test('the remapped Light key starts the pair and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' }, ['KeyO']);
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await tapLight(page, 'KeyJ');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await tapLight(page, 'KeyO');
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the remapped first press lands the near straight').toBe(hp0 - 9);
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await tapLight(page, 'KeyO');
  await actionBecomes(page, 'player', 'banditFarStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the remapped second press lands the far straight').toBe(hp0 - 18);
  expect(errors).toEqual([]);
});

test('the emulated pad Light starts the alternating pair on the shared route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connectPad(page);
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await wakePad(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await padLight(page);
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad press lands the near straight').toBe(hp0 - 9);
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await padLight(page);
  await actionBecomes(page, 'player', 'banditFarStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the second pad press lands the far straight').toBe(hp0 - 18);
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and alternates the full pair again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditFarStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(200 - 18);

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 140);
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await tapLight(page);
  await actionBecomes(page, 'player', 'banditFarStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the alternating pair once each').toBe(200 - 18);
  expect(errors).toEqual([]);
});

test('the stand move list names both straights with their Light command', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and guide routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  await expect(guide.locator('.guide-item').filter({ hasText: 'Короткий прямой' })).toHaveCount(1);
  const farRow = guide.locator('.guide-item').filter({ hasText: 'Ответный прямой' });
  await expect(farRow).toHaveCount(1);
  await expect(farRow).toContainText('J');
  expect(errors).toEqual([]);
});

test('the mirrored second seat and Animation Viewer stage the far straight in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'bandit' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(arena(page), 'the second seat mirrors the right-facing kit to face left').toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'far-straight-idle-p2-mirrored-1366x768-ru.png') });

  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();
  await page.goto(`${origin}/animations.html?char=bandit&id=banditFarStraight&out=hit`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'bandit:banditFarStraight:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer offers both registered straight scenes, the downward heavy and the standing Lead Kick').toEqual(expect.arrayContaining(['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge']));
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  // Scrub to the far contact cel: the range input pauses playback and redraws that exact frame.
  const contactStep = Math.round(0.07 / (1 / 120)) + 4;
  const percent = Math.round((contactStep / total) * 100);
  await page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, percent);
  await expect(frame).toHaveAttribute('data-sprite', 'banditFarStraight-2');
  const scrubbed = Number(await frame.getAttribute('data-step'));
  expect(scrubbed, 'the scrub sits inside the far active window').toBeGreaterThanOrEqual(Math.round(0.07 / (1 / 120)));
  expect(scrubbed, 'the scrub stays inside the far active window').toBeLessThan(Math.round((0.07 + 0.07) / (1 / 120)));
  await frame.screenshot({ path: path.join(shots, 'far-straight-viewer-hit-1366x768-ru.png') });

  // The near sibling resolves to its own distinct registered drawing at the same step contract.
  await page.goto(`${origin}/animations.html?char=bandit&id=banditNearStraight&out=hit`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'bandit:banditNearStraight:hit');
  const nearTotal = Number(await frame.getAttribute('data-total'));
  const nearStep = Math.round(0.06 / (1 / 120)) + 4;
  await page.locator('#viewer-range').evaluate((range, percent) => {
    const input = range as HTMLInputElement;
    input.value = String(percent);
    input.dispatchEvent(new Event('input'));
  }, Math.round((nearStep / nearTotal) * 100));
  await expect(frame).toHaveAttribute('data-sprite', 'banditNearStraight-2');

  // The whiff scene keeps the target clear of the extended far sleeve, so the
  // approved contact cel reads completely in the viewer camera.
  await page.goto(`${origin}/animations.html?char=bandit&id=banditFarStraight&out=whiff`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'bandit:banditFarStraight:whiff');
  const whiffTotal = Number(await frame.getAttribute('data-total'));
  await page.locator('#viewer-range').evaluate((range, percent) => {
    const input = range as HTMLInputElement;
    input.value = String(percent);
    input.dispatchEvent(new Event('input'));
  }, Math.round((contactStep / whiffTotal) * 100));
  await expect(frame).toHaveAttribute('data-sprite', 'banditFarStraight-2');
  await frame.screenshot({ path: path.join(shots, 'far-straight-viewer-whiff-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=bandit&id=banditFarStraight&out=hit&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirrored).toHaveAttribute('data-scene', 'bandit:banditFarStraight:hit');
  await expect(mirrored).toHaveAttribute('data-playing', 'true');
  await expect(mirrored).toHaveAttribute('data-side', '-1');
  await page.waitForTimeout(500);
  await mirrored.screenshot({ path: path.join(shots, 'far-straight-viewer-hit-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the DEV touch panel taps Light for the pair and reaches the far straight', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('bandit');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-22T10:00:00Z'));
  await launch(page);
  await setDummy(page, 'idle');
  const control = (input: string) => page.locator(`.touch-controls [data-input="${input}"]`);
  const lightButton = control('light');
  await expect(lightButton).toBeVisible();
  const box = await lightButton.boundingBox();
  expect(box, 'the light button has a box').not.toBeNull();
  expect(box!.width, 'the light button width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'the light button height').toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input="light"]'), {
    x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
  }), 'the light button is reachable').toBe(true);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (input: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(input).boundingBox();
    expect(target, `${input} has a box`).not.toBeNull();
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const touchGap = (id: number, input: 'left' | 'right'): Promise<void> => (async () => {
    const point = await center(input, id);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
  })();
  const endTouch = (): Promise<void> => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }).then(() => undefined);
  const walkIn = async (id: number): Promise<void> => {
    const point = await center('right', id);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    for (let i = 0; i < 600 && await gap(page) > 140; i++) await page.clock.runFor(40);
    await endTouch();
    await page.clock.runFor(200);
    expect(await gap(page), 'the touch walk stops inside the straight reach').toBeLessThan(160);
  };
  const reachGap = async (target: number, id: number): Promise<void> => {
    if (Math.abs(await gap(page) - target) > 6) {
      const input = await gap(page) > target ? 'right' : 'left';
      await touchGap(id, input);
      for (let i = 0; i < 600; i++) {
        const current = await gap(page);
        if (input === 'right' ? current <= target : current >= target) break;
        await page.clock.runFor(20);
      }
      await endTouch();
    }
    await page.clock.runFor(220);
    expect(Math.abs(await gap(page) - target), `the touch walk stands near the ${target}px gap`).toBeLessThanOrEqual(12);
  };
  const tap = async (id: number): Promise<void> => {
    const point = await center('light', id);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [point] });
    await page.clock.runFor(30);
    await endTouch();
    await page.clock.runFor(30);
  };
  await walkIn(1);
  const hp0 = await hpNow(page, 'worker');
  await tap(2);
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the first touch tap lands the near straight').toBe(hp0 - 9);
  await page.clock.runFor(120);
  await reachGap(210, 3);
  await tap(4);
  await actionBecomes(page, 'player', 'banditFarStraight');
  await celShot(page, 'player', 'active', 'far-straight-touch-p1-360x800-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the second touch tap lands the far straight').toBe(hp0 - 18);
  expect(errors).toEqual([]);
});
