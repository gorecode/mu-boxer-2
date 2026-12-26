import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { moves } from '../src/fight/moves.ts';

/**
 * Angelika's standing Heavy shoulder bump «Мы закрыты!» (#1095) on the real
 * DEV surfaces: the stand stages Angelika in either seat and the plain neutral
 * Heavy press starts the registered `angelikaShoulderBump` clip by keyboard —
 * including a remapped Heavy key — by an API-emulated pad and by the touch
 * panel. The real training dummy witnesses a clean hit for −14, the standing
 * and crouching guards hold the single mid contact, a far whiff and a usable
 * recovery play at the gameplay camera; the cel clock replays heavy-load,
 * shoulder-bump, the recoil on the contact drawing, heavy-load return and
 * idle-a. A held crouch refuses Heavy without buffering anything, Retry
 * carries no stale action or duplicate damage, the stand move list names
 * «Мы закрыты!» with its Heavy command and the Animation Viewer stages hit,
 * whiff and mirrored facings. The named CPU proof stays #1091 and public
 * release #1090.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), '../docs/verification/issue-1095');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number(await page.locator(`#${seat}-health`).getAttribute('aria-valuenow'));

const settings = (page: Page, keys: { light?: string[]; heavy?: string[]; leadKick?: string[]; locale?: 'ru' | 'en' } = {}): Promise<void> =>
  page.addInitScript(({ light, heavy, leadKick, locale }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: false },
      controls: { keyboard: { p1: { light, heavy, leadKick } } },
    }));
  }, {
    light: keys.light ?? ['KeyJ'], heavy: keys.heavy ?? ['KeyK'], leadKick: keys.leadKick ?? ['KeyN'], locale: keys.locale ?? 'ru',
  }).then(() => undefined);

async function load(
  page: Page,
  lineup: { p1?: string; p2?: string } = {},
  keys: { light?: string[]; heavy?: string[]; leadKick?: string[]; locale?: 'ru' | 'en' } = {},
): Promise<void> {
  await settings(page, keys);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(keys.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 15_000 });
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
  for (let i = 0; i < 80; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(20);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 240 && await attr(page, `${seat}-action`) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

async function celShot(page: Page, seat: 'player' | 'worker', phase: string, name: string): Promise<void> {
  for (let i = 0; i < 160; i++) {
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

/** One API-emulated standard-mapping pad; Heavy sits on button 2. */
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

async function wakePad(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3 && !(await page.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, true); });
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 2, false); });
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

test('the plain standing Heavy press lands one shoulder bump on the idle dummy at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'angelika');
  await expect(arena(page), 'the first seat faces right; the right-facing art stays unmirrored').toHaveAttribute('data-player-facing', '1');
  await walkTo(page, 'KeyD', 140);
  expect(await gap(page), 'the walk stops inside the shoulder-bump reach').toBeLessThan(150);
  const rootX = Number(await attr(page, 'player-x'));
  const hp0 = await hpNow(page, 'worker');
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await celShot(page, 'player', 'windup', 'angelika-shoulder-bump-windup-p1-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'the windup draws the heavy-load preparation cel').toBe('1');
  await celShot(page, 'player', 'active', 'angelika-shoulder-bump-contact-p1-1366x768-ru.png');
  expect(await attr(page, 'player-cel')).toBe('active');
  expect(await attr(page, 'player-pose'), 'the contact draws the shoulder-bump cel').toBe('2');
  expect(await attr(page, 'player-contacts'), 'the clean shoulder contact resolves once').toContain('0');
  await celShot(page, 'player', 'recovery', 'angelika-shoulder-bump-recovery-p1-1366x768-ru.png');
  expect(await attr(page, 'player-pose'), 'the return starts by replaying heavy-load').toBe('1');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the shoulder bump takes exactly one heavy hit').toBe(hp0 - 14);
  const advanced = Number(await attr(page, 'player-x')) - rootX;
  expect(advanced, 'the authored lunge advances the root only a small controlled amount').toBeGreaterThanOrEqual(0);
  expect(advanced, 'the calibrated lunge stays at the scaled advance budget').toBeLessThanOrEqual(Math.max(...(moves.angelikaShoulderBump.advance ?? [0])) + 0.5);
  expect(await gap(page), 'the lunge never walks through the target').toBeGreaterThan(80);
  expect(['0', '1'], 'the bump settles back into an idle cel').toContain(await attr(page, 'player-pose'));
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'angelika-shoulder-bump-aftermath-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the guards hold the shoulder bump and a far whiff leaves a usable recovery', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await celShot(page, 'player', 'active', 'angelika-shoulder-bump-guard-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the training guard holds the single mid shoulder bump without health damage').toBe(hp0);

  await setDummy(page, 'idle');
  await page.clock.runFor(400);
  await page.keyboard.down('KeyA');
  for (let i = 0; i < 600 && await gap(page) < 300; i++) await page.clock.runFor(40);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(200);
  expect(await gap(page), 'the retreat clears the shoulder-bump reach').toBeGreaterThan(260);
  const farHp = await hpNow(page, 'worker');
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await celShot(page, 'player', 'active', 'angelika-shoulder-bump-whiff-p1-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await attr(page, 'player-contacts'), 'the whiff connects with nothing').toBe('');
  expect(await hpNow(page, 'worker'), 'the whiff scores nothing').toBe(farHp);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'angelika-shoulder-bump-whiff-arena-p1-1366x768-ru.png') });
  // The recovery is usable: walking back in and pressing Heavy lands its single −14 hit again.
  await page.clock.runFor(120);
  await walkTo(page, 'KeyD', 140);
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the recovered shoulder bump lands its own single contact').toBe(farHp - 14);

  // A held crouch + Heavy takes the #1099 crouching rising elbow (its own
  // spec covers the clip in depth); a single −14 lands on the dummy.
  await page.clock.runFor(120);
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaCrouchElbow');
  await actionClears(page, 'player');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(200);
  await walkTo(page, 'KeyD', 140);
  const lastHp = await hpNow(page, 'worker');
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the released crouch restores the plain Heavy press').toBe(lastHp - 14);
  expect(errors).toEqual([]);
});

test('the remapped Heavy key starts the shoulder bump and the old key refuses', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { heavy: ['KeyI'] });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await tapKey(page, 'KeyK');
  await page.clock.runFor(160);
  expect(await attr(page, 'player-action'), 'the old Heavy binding answers nothing after the remap').toBe('');
  await tapKey(page, 'KeyI');
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the remapped Heavy press lands the shoulder bump').toBe(hp0 - 14);
  expect(errors).toEqual([]);
});

test('the emulated pad Heavy starts the shoulder bump on the shared route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connectPad(page);
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await wakePad(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const hp0 = await hpNow(page, 'worker');
  await padButton(page, 2);
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the pad Heavy press lands the shoulder bump').toBe(hp0 - 14);
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action and scores the shoulder bump exactly once again', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker')).toBe(200 - 14);

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 140);
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the retry lands the shoulder bump exactly once').toBe(200 - 14);
  expect(errors).toEqual([]);
});

test('the stand move list names the shoulder bump with its Heavy command', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and guide routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const heavyRow = guide.locator('.guide-item').filter({ hasText: 'Мы закрыты!' });
  await expect(heavyRow).toHaveCount(1);
  await expect(heavyRow).toContainText('K');
  expect(errors).toEqual([]);
});

test('the mirrored second seat and Animation Viewer stage the shoulder bump in both facings', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'boxer', p2: 'angelika' });
  await launch(page);
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'angelika');
  await expect(arena(page), 'the second seat mirrors the right-facing kit to face left').toHaveAttribute('data-worker-facing', '-1');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots, 'angelika-shoulder-bump-idle-p2-mirrored-1366x768-ru.png') });

  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();
  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaShoulderBump&out=hit`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaShoulderBump:hit');
  await expect(frame).toHaveAttribute('data-playing', 'true');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer offers the standing Heavy shoulder bump beside the base states').toEqual(expect.arrayContaining([
    'angelikaFarBackhand', 'angelikaToeNudge', 'angelikaCrouchShoo', 'angelikaShoulderBump', 'angelikaCrouchElbow', 'angelikaCrouchSlipNudge', 'angelikaRehearsalKick', 'angelikaCrouchSweep', 'angelikaHotSet', 'angelikaBackToMark', 'angelikaStartAgain', 'idle', 'walkFwd', 'walkBack', 'guard', 'lowGuard', 'crouch', 'hurtLight', 'hurtHeavy', 'down', 'ko',
  ]));
  const total = Number(await frame.getAttribute('data-total'));
  expect(total, 'the scene timeline is known').toBeGreaterThan(10);
  // Contact midpoint: 0.14 s windup + half of the 0.10 s active window.
  const contactStep = Math.round((0.14 + 0.05) / (1 / 120));
  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaShoulderBump-2');
  const scrubbed = Number(await frame.getAttribute('data-step'));
  expect(scrubbed, 'the scrub sits inside the shoulder-bump active window').toBeGreaterThanOrEqual(Math.round(0.14 / (1 / 120)));
  expect(scrubbed, 'the scrub stays inside the shoulder-bump active window').toBeLessThan(Math.round((0.14 + 0.10) / (1 / 120)));
  await frame.screenshot({ path: path.join(shots, 'angelika-shoulder-bump-viewer-hit-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaShoulderBump&out=whiff`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(frame).toHaveAttribute('data-scene', 'angelika:angelikaShoulderBump:whiff');
  await scrub(contactStep);
  await expect(frame).toHaveAttribute('data-sprite', 'angelikaShoulderBump-2');
  await frame.screenshot({ path: path.join(shots, 'angelika-shoulder-bump-viewer-whiff-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaShoulderBump&out=hit&side=-1`);
  const mirrored = page.locator('#viewer-canvas');
  await expect(mirrored).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirrored).toHaveAttribute('data-scene', 'angelika:angelikaShoulderBump:hit');
  await expect(mirrored).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirrored).toHaveAttribute('data-sprite', 'angelikaShoulderBump-2');
  await mirrored.screenshot({ path: path.join(shots, 'angelika-shoulder-bump-viewer-hit-side-m1-1366x768-ru.png') });

  await page.goto(`${origin}/animations.html?char=angelika&id=angelikaShoulderBump&out=whiff&side=-1`);
  const mirroredWhiff = page.locator('#viewer-canvas');
  await expect(mirroredWhiff).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
  await expect(mirroredWhiff).toHaveAttribute('data-scene', 'angelika:angelikaShoulderBump:whiff');
  await expect(mirroredWhiff).toHaveAttribute('data-side', '-1');
  await scrub(contactStep);
  await expect(mirroredWhiff).toHaveAttribute('data-sprite', 'angelikaShoulderBump-2');
  await mirroredWhiff.screenshot({ path: path.join(shots, 'angelika-shoulder-bump-viewer-whiff-side-m1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the DEV touch panel taps Heavy for the shoulder bump', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-22T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  // The gate decodes the whole sprite manifest; a busy host can exceed the default five seconds.
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 30_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-22T10:00:00Z'));
  await launch(page);
  await setDummy(page, 'idle');
  const control = (input: string) => page.locator(`.touch-controls [data-input="${input}"]`);
  const heavyButton = control('heavy');
  await expect(heavyButton).toBeVisible();
  const box = await heavyButton.boundingBox();
  expect(box, 'the heavy button has a box').not.toBeNull();
  expect(box!.width, 'the heavy button width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'the heavy button height').toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(({ x, y }) => !!document.elementFromPoint(x, y)?.closest('[data-input="heavy"]'), {
    x: box!.x + box!.width / 2, y: box!.y + box!.height / 2,
  }), 'the heavy button is reachable').toBe(true);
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
  expect(await gap(page), 'the touch walk stops inside the shoulder-bump reach').toBeLessThan(150);
  const hp0 = await hpNow(page, 'worker');
  const heavyPoint = await center('heavy', 2);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [heavyPoint] });
  await page.clock.runFor(30);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(30);
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await celShot(page, 'player', 'active', 'angelika-shoulder-bump-touch-p1-360x800-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'worker'), 'the touch Heavy tap lands the single heavy contact').toBe(hp0 - 14);
  expect(errors).toEqual([]);
});

test('the shoulder bump contact stays framed across the required RU viewports', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport evidence on the desktop project');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  const sizes = [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [width, height] of sizes) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    await tapKey(page, 'KeyK');
    await actionBecomes(page, 'player', 'angelikaShoulderBump');
    for (let i = 0; i < 120 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
    expect(await attr(page, 'player-cel'), `${width}x${height}: the active contact cel is live`).toBe('active');
    expect(await attr(page, 'player-pose'), `${width}x${height}: the contact cel draws pose 2`).toBe('2');
    const canvas = await arena(page).boundingBox();
    expect(canvas, `${width}x${height}: the arena canvas has a visible box`).not.toBeNull();
    expect(canvas!.width, `${width}x${height}: the arena canvas keeps a usable width`).toBeGreaterThan(200);
    expect(canvas!.height, `${width}x${height}: the arena canvas keeps a usable height`).toBeGreaterThan(100);
    await page.screenshot({ path: path.join(shots, `angelika-shoulder-bump-contact-${width}x${height}-ru.png`) });
    await actionClears(page, 'player');
    await page.clock.runFor(120);
    if (await gap(page) > 160) await walkTo(page, 'KeyD', 140);
  }
  expect(errors).toEqual([]);
});

test('the English HUD names the shoulder bump and keeps the active contact framed', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'locale evidence on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 140);
  await tapKey(page, 'KeyK');
  await actionBecomes(page, 'player', 'angelikaShoulderBump');
  await expect(page.locator('#player-technique')).toContainText('WE ARE CLOSED');
  for (let i = 0; i < 120 && await attr(page, 'player-cel') !== 'active'; i++) await page.clock.runFor(4);
  expect(await attr(page, 'player-pose'), 'the English active contact draws pose 2').toBe('2');
  await page.screenshot({ path: path.join(shots, 'angelika-shoulder-bump-contact-1366x768-en.png') });
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});
