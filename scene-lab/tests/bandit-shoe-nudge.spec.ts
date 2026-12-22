import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';

/**
 * The standing short Lead Kick «Короткий удар ногой» (#1054) on the real DEV
 * surfaces: the stand stages Bandit in either seat and the plain neutral
 * Lead Kick press starts the registered `banditShoeNudge` clip by keyboard —
 * including a remapped Lead Kick key — by an API-emulated pad and by the
 * touch panel. The real training dummy witnesses a clean hit for −9, the
 * standing guard holding the single mid contact, a far whiff and a reusable
 * recovery at the gameplay camera; the cel clock replays kick-load, shoe-nudge,
 * the recoil, the kick-load return and idle-a. The held crouch refuses the
 * standing kick before the buffer, Retry carries no stale action or duplicate
 * damage, the kick never moves the Light side selector, the stand move list
 * names the kick with its Lead Kick command and the Animation Viewer stages
 * both facings. Public pickers, the Story queue and the named CPU policy stay
 * their own tasks (#1042, #1050).
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1054');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, keys: { light?: string[]; heavy?: string[]; leadKick?: string[] } = {}): Promise<void> =>
  page.addInitScript(({ light, heavy, leadKick }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: false },
      controls: { keyboard: { p1: { light, heavy, leadKick } } },
    }));
  }, { light: keys.light ?? ['KeyJ'], heavy: keys.heavy ?? ['KeyK'], leadKick: keys.leadKick ?? ['KeyN'] }).then(() => undefined);

async function load(page: Page, lineup: { p1?: string; p2?: string } = {}, keys: { light?: string[]; heavy?: string[]; leadKick?: string[] } = {}): Promise<void> {
  await settings(page, keys);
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

async function tapKey(page: Page, code: string): Promise<void> {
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
  for (let i = 0; i < 200 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string): Promise<void> {
  for (let i = 0; i < 120; i++) {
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

/** One API-emulated standard-mapping pad; Light sits on button 0, Lead Kick on button 1. */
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
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 1, true); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 1, false); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  expect(await page.locator('#gamepad-state').innerText(), 'the emulated pad is chosen by the reader').toContain('ГОТОВ');
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
}

async function padButton(page: Page, index: number): Promise<void> {
  await page.evaluate(index => { (window as unknown as PadsWindow).__pads.setButton(0, index, true); }, index);
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
  await page.evaluate(index => { (window as unknown as PadsWindow).__pads.setButton(0, index, false); }, index);
  for (let f = 0; f < 3; f++) await page.clock.runFor(20);
}

test.beforeAll(() => {
  mkdirSync(shots, { recursive: true });
});

test('the plain Lead Kick press lands one short kick on the standing dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'bandit');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await walkTo(page, 'KeyD', 140);
  expect(await gap(page), 'the walk stops inside the short kick reach').toBeLessThan(150);
  const rootX = Number(await attr(page, 'player-x'));
  const hp0 = await hpNow(page, 'worker');
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await celShot(page, 'player', 'windup', 'bandit-shoe-nudge-windup-p1-1366x768-ru.png');
  await celShot(page, 'player', 'active', 'bandit-shoe-nudge-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-pose'), 'the contact draws the shoe-nudge cel').toBe('2');
  expect(await attr(page, 'player-contacts'), 'the clean short-kick contact resolves once').toContain('0');
  await celShot(page, 'player', 'recovery', 'bandit-shoe-nudge-recovery-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the short kick takes exactly one light hit').toBe(hp0 - 9);
  expect(Number(await attr(page, 'player-x')), 'the fixed root keeps its footprint through the kick').toBe(rootX);
  expect(['0', '1'], 'the kick settles back into an idle cel').toContain(await attr(page, 'player-pose'));
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'bandit-shoe-nudge-aftermath-p1-1366x768-ru.png') });
  // The kick never moved the standing Light side selector: the next Light
  // press still starts the near-hand straight from the fresh jab slot.
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await actionBecomes(page, 'player', 'banditNearStraight');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('the standing guard holds the short kick and a far whiff leaves a usable recovery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await celShot(page, 'player', 'active', 'bandit-shoe-nudge-guard-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the standing guard holds the mid kick without health damage').toBe(hp0);

  await setDummy(page, 'idle');
  await page.clock.runFor(400);
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the short kick reach').toBeGreaterThan(260);
  const farHp = await hpNow(page, 'worker');
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await celShot(page, 'player', 'active', 'bandit-shoe-nudge-whiff-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'bandit-shoe-nudge-whiff-arena-p1-1366x768-ru.png') });
  // The recovery is usable: walking back in and pressing Lead Kick lands its single −9 hit again.
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the recovered short kick lands its own single contact').toBe(farHp - 9);

  // The held crouch refuses the standing kick before the buffer; the later
  // crouching Lead Kick (#1058) owns that chord.
  await page.clock.runFor(120);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'bandit-shoe-nudge-crouch-refused-p1-1366x768-ru.png') });
  await tapKey(page, 'KeyN');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the held crouch starts no standing kick').toBe('');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(200);
  expect(errors).toEqual([]);
});

test('the remapped Lead Kick key starts the short kick and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' }, { leadKick: ['KeyO'] });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await tapKey(page, 'KeyN');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-action'), 'the old Lead Kick binding answers nothing after the remap').toBe('');
  await tapKey(page, 'KeyO');
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the remapped Lead Kick press lands the short kick').toBe(hp0 - 9);
  expect(errors).toEqual([]);
});

test('the emulated pad Lead Kick starts the short kick on the shared route', async ({ page }, info) => {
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
  await padButton(page, 1);
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad Lead Kick press lands the short kick').toBe(hp0 - 9);
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the short kick exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(200 - 9);

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 140);
  await tapKey(page, 'KeyN');
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the short kick exactly once').toBe(200 - 9);
  expect(errors).toEqual([]);
});

test('the stand move list names the short kick with its Lead Kick command', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and guide routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'bandit', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="kicks"]').click();
  const kickRow = guide.locator('.guide-item').filter({ hasText: 'Короткий удар ногой' });
  await expect(kickRow).toHaveCount(1);
  await expect(kickRow).toContainText('N');
  expect(errors).toEqual([]);
});

test('the mirrored second seat and Animation Viewer stage the short kick in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p2: 'bandit' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(arena(page), 'the second seat mirrors the right-facing kit to face left').toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'bandit-shoe-nudge-idle-p2-mirrored-1366x768-ru.png') });

  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();
  await page.goto(`${origin}/animations.html?char=bandit&id=banditShoeNudge&out=hit`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'bandit:banditShoeNudge:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer offers both straights, the downward heavy and the standing Lead Kick').toEqual(expect.arrayContaining(['banditNearStraight', 'banditFarStraight', 'banditHeavyDrop', 'banditShoeNudge']));
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  // Scrub to the contact cel: the range input spans viewer steps and pauses playback on input.
  const contactStep = Math.round((0.08 + 0.04) / (1 / 120));
  await page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'banditShoeNudge-2');
  const scrubbed = Number(await frame.getAttribute('data-step'));
  expect(scrubbed, 'the scrub sits inside the short-kick active window').toBeGreaterThanOrEqual(Math.round(0.08 / (1 / 120)));
  expect(scrubbed, 'the scrub stays inside the short-kick active window').toBeLessThan(Math.round((0.08 + 0.08) / (1 / 120)));
  await frame.screenshot({ path: path.join(shots, 'bandit-shoe-nudge-viewer-hit-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=bandit&id=banditShoeNudge&out=whiff`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'bandit:banditShoeNudge:whiff');
  await page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'banditShoeNudge-2');
  await frame.screenshot({ path: path.join(shots, 'bandit-shoe-nudge-viewer-whiff-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=bandit&id=banditShoeNudge&out=hit&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirrored).toHaveAttribute('data-scene', 'bandit:banditShoeNudge:hit');
  await expect(mirrored).toHaveAttribute('data-side', '-1');
  await page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, contactStep);
  await expect(mirrored).toHaveAttribute('data-sprite', 'banditShoeNudge-2');
  await mirrored.screenshot({ path: path.join(shots, 'bandit-shoe-nudge-viewer-hit-side-m1-1366x768-ru.png') });

  // The isolated contact drawing in the mirrored facing shows the raised shoe
  // and the planted supporting sole without the opponent covering the limb.
  await page.goto(`${origin}/animations.html?char=bandit&id=banditShoeNudge&out=whiff&side=-1`);
  const mirroredWhiff = page.locator('#viewer-canvas');
  await expect(mirroredWhiff).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirroredWhiff).toHaveAttribute('data-scene', 'bandit:banditShoeNudge:whiff');
  await expect(mirroredWhiff).toHaveAttribute('data-side', '-1');
  await page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, contactStep);
  await expect(mirroredWhiff).toHaveAttribute('data-sprite', 'banditShoeNudge-2');
  await mirroredWhiff.screenshot({ path: path.join(shots, 'bandit-shoe-nudge-viewer-whiff-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the DEV touch panel taps Lead Kick for the short kick', async ({ page }, info) => {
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
  const kickButton = control('leadKick');
  await expect(kickButton).toBeVisible();
  const box = await kickButton.boundingBox();
  expect(box, 'the lead-kick button has a box').not.toBeNull();
  expect(box!.width, 'the lead-kick button width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'the lead-kick button height').toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input="leadKick"]'), {
    x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
  }), 'the lead-kick button is reachable').toBe(true);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (input: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(input).boundingBox();
    expect(target, `${input} has a box`).not.toBeNull();
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const rightPoint = await center('right', 1);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rightPoint] });
  for (let i = 0; i < 600 && await gap(page) > 140; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  expect(await gap(page), 'the touch walk stops inside the short kick reach').toBeLessThan(150);
  const hp0 = await hpNow(page, 'worker');
  const kickPoint = await center('leadKick', 2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [kickPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'banditShoeNudge');
  await celShot(page, 'player', 'active', 'bandit-shoe-nudge-touch-p1-360x800-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch Lead Kick tap lands the single light contact').toBe(hp0 - 9);
  expect(errors).toEqual([]);
});
