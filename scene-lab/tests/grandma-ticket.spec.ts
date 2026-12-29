import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { combatData } from '../src/fight/combat-data.ts';
import { skipIntro } from './cutscene-input.ts';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * The Ticket No. 111 special on the real DEV surfaces (#1036): the stand stages
 * Grandma in the lead seat, the relative Back → Forward + Light chord starts
 * the registered cast by keyboard — including a remapped key — by an
 * API-emulated pad and by the touch panel, and the real training dummy
 * witnesses the clean hit at the gameplay camera while the crouched low guard
 * holds the band. The plain Light press keeps the palm alternation, Retry
 * carries no stale action, flight or duplicate damage, the stand's move list
 * names the cast with its chord, and the Animation Viewer lists the exact
 * scene. Public pickers, the Story queue and CPU selection stay their own
 * tasks (#1020, #1026).
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1036');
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
  await page.clock.install({ time: new Date('2026-12-23T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await page.clock.pauseAt(new Date('2026-12-23T10:00:00Z'));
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

async function tapLight(page: Page, code = 'KeyJ'): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(30);
  await page.keyboard.up(code);
}

/** One relative Back → Forward + Light chord as real key taps; facing 1 reads A → D + J. */
async function chord(page: Page, light = 'KeyJ', back = 'KeyA', forward = 'KeyD'): Promise<void> {
  await page.keyboard.down(back);
  await page.clock.runFor(40);
  await page.keyboard.up(back);
  await page.clock.runFor(40);
  await page.keyboard.down(forward);
  await page.clock.runFor(40);
  await page.keyboard.up(forward);
  await page.clock.runFor(40);
  await tapLight(page, light);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 60; i++) {
    if (await attr(page, `${seat}-action`) === (value ?? '')) return;
    await page.clock.runFor(20);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

interface PadsWindow extends Window {
  __pads: {
    setButton(slot: number, index: number, pressed: boolean): void;
    connect(slot: number, connected: boolean): void;
  };
}

/** One API-emulated standard-mapping pad: Light on button 0, d-pad back 14, d-pad forward 15. */
async function wakePad(page: Page): Promise<void> {
  for (let attempt = 0; attempt < 3 && (await attr(page, 'pad')) !== 'ready'; attempt++) {
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, true); });
    await page.clock.runFor(80);
    await page.evaluate(() => { (window as unknown as PadsWindow).__pads.setButton(0, 0, false); });
    await page.clock.runFor(60);
  }
  expect(await attr(page, 'pad'), 'the emulated pad is chosen by the reader').toBe('ready');
  for (let f = 0; f < 6; f++) await page.clock.runFor(20);
}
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

async function padChord(page: Page): Promise<void> {
  // D-pad back (14 at facing right), release, then d-pad forward (15) held
  // while the Light button presses — the proven chord taps.
  const set = async (index: number, pressed: boolean): Promise<void> => {
    await page.evaluate(({ index, pressed }: { index: number; pressed: boolean }) => {
      (window as unknown as PadsWindow).__pads.setButton(0, index, pressed);
    }, { index, pressed });
  };
  await set(14, true);
  await page.clock.runFor(60);
  await set(14, false);
  await set(15, true);
  await set(0, true);
  await page.clock.runFor(60);
  await set(0, false);
  await set(15, false);
  await page.clock.runFor(40);
}

test.beforeAll(() => {
});

test('the chord casts the ticket and the standing dummy takes the one blockable contact at the gameplay camera', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 560);
  expect(await gap(page), 'the walk leaves the ticket room to cover visible distance').toBeGreaterThan(400);

  const hp0 = await hpNow(page, 'worker');
  await chord(page);
  await actionBecomes(page, 'player', 'grandmaTicket');
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'ticket-cast-p1-1366x768-ru.png') });
  for (let i = 0; i < 240 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, 'player-action'), 'the cast completes into the idle').toBe('');
  // The flight covered visible screen distance before the contact: the ticket
  // left at the cast's own launch point and resolved at the dummy's range.
  // One atomic snapshot per poll: the ticket spawns, covers the dummy's range
  // and resolves; the HUD exposes the flight and the contact lands as damage.
  let contactSeen = false;
  let farthest = 0;
  for (let i = 0; i < 40 && !contactSeen; i++) {
    const snap = await page.evaluate(() => {
      const arena = document.querySelector('#arena');
      const get = (key: string): string => arena?.getAttribute(`data-${key}`) ?? '';
      return { tickets: get('tickets'), ticketX: get('ticket-x'), px: get('player-x'), hp: get('worker-hp-value') };
    });
    if (snap.tickets === '1' && snap.ticketX) farthest = Math.max(farthest, Number(snap.ticketX));
    if (snap.tickets === '0' && farthest > 0) contactSeen = true;
    await page.clock.runFor(50);
  }
  expect(contactSeen, 'the ticket flew, covered visible distance and resolved').toBe(true);
  const launchX = Number(await attr(page, 'player-x')) + 150;
  expect(farthest, 'the ticket covered visible screen distance').toBeGreaterThan(launchX + 200);
  expect(await hpNow(page, 'worker'), 'the flying ticket takes exactly its ordinary damage').toBe(hp0 - 6);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'ticket-aftermath-p1-1366x768-ru.png') });

  // The plain Light press keeps the palm alternation on the same button.
  await walkTo(page, 'KeyD', 150);
  const palmHp = await hpNow(page, 'worker');
  await tapLight(page);
  await actionBecomes(page, 'player', 'grandmaNearPalm');
  for (let i = 0; i < 200 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the plain Light lands the palm, not a ticket').toBe(palmHp - 9);
  expect(errors).toEqual([]);
});

test('the crouched low guard dummy holds the ticket without damage', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'guard');
  await walkTo(page, 'KeyD', 560);
  const hp0 = await hpNow(page, 'worker');
  await chord(page);
  await actionBecomes(page, 'player', 'grandmaTicket');
  for (let i = 0; i < 300 && await attr(page, 'player-action') !== ''; i++) await page.clock.runFor(20);
  expect(await hpNow(page, 'worker'), 'the guard dummy holds the ticket without health damage').toBe(hp0);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'ticket-guard-p1-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('the remapped Light key carries the chord and the old key refuses it', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' }, ['KeyU']);
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 560);
  const hp0 = await hpNow(page, 'worker');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(40);
  await chord(page, 'KeyJ');
  await page.clock.runFor(200);
  expect(await attr(page, 'player-action'), 'the old binding answers nothing after the remap').toBe('');
  await page.keyboard.up('KeyS');
  await page.clock.runFor(200);
  await chord(page, 'KeyU');
  await actionBecomes(page, 'player', 'grandmaTicket');
  for (let i = 0; i < 20 && await attr(page, 'tickets') !== '1'; i++) await page.clock.runFor(50);
  for (let i = 0; i < 60 && await attr(page, 'tickets') !== '0'; i++) await page.clock.runFor(50);
  expect(await hpNow(page, 'worker'), 'the remapped chord lands the same ticket').toBe(hp0 - 6);
  expect(errors).toEqual([]);
});

test('the emulated pad d-pad chord starts the same cast on the shared route', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pads on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await connectPad(page);
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  // The first synthetic press wakes the pad poller and is swallowed.
  await wakePad(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 560);
  const hp0 = await hpNow(page, 'worker');
  await padChord(page);
  await actionBecomes(page, 'player', 'grandmaTicket');
  for (let i = 0; i < 20 && await attr(page, 'tickets') !== '1'; i++) await page.clock.runFor(50);
  for (let i = 0; i < 60 && await attr(page, 'tickets') !== '0'; i++) await page.clock.runFor(50);
  expect(await hpNow(page, 'worker'), 'the pad chord lands the same single contact').toBe(hp0 - 6);
  expect(errors).toEqual([]);
});

test('Retry relaunches without a stale action, flight or duplicate damage', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard route with canvas evidence');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await walkTo(page, 'KeyD', 560);
  await chord(page);
  await actionBecomes(page, 'player', 'grandmaTicket');
  for (let i = 0; i < 20 && await attr(page, 'tickets') !== '1'; i++) await page.clock.runFor(50);
  for (let i = 0; i < 60 && await attr(page, 'tickets') !== '0'; i++) await page.clock.runFor(50);
  expect(await hpNow(page, 'worker')).toBe(200 - 6);

  await page.keyboard.press('Escape');
  await page.locator('#pause-restart').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();
  expect(await attr(page, 'player-action'), 'the rebuilt round carries no stale action').toBe('');
  expect(await hpNow(page, 'worker'), 'the rebuilt round restores the dummy health').toBe(200);
  await walkTo(page, 'KeyD', 560);
  await chord(page);
  await actionBecomes(page, 'player', 'grandmaTicket');
  for (let i = 0; i < 20 && await attr(page, 'tickets') !== '1'; i++) await page.clock.runFor(50);
  for (let i = 0; i < 60 && await attr(page, 'tickets') !== '0'; i++) await page.clock.runFor(50);
  expect(await hpNow(page, 'worker'), 'the retry lands the ticket exactly once').toBe(200 - 6);
  expect(errors).toEqual([]);
});

test('the stand move list names the cast with its chord and the viewer lists the exact scene', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard and viewer routes on the desktop project');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  const guide = page.locator('#guide-list');
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const ticketRow = guide.locator('.guide-item').filter({ hasText: 'Талон №111' });
  await expect(ticketRow).toHaveCount(1);
  await expect(ticketRow).toContainText('J');
  await page.keyboard.press('Escape');
  // The viewer page runs on its own clocks: leave the stand's paused clock behind.
  await page.clock.resume();

  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaTicket`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20000 });
  await expect(frame).toHaveAttribute('data-scene', 'grandma:grandmaTicket:hit');
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes, 'the viewer lists the ticket cast scene').toContain('grandmaTicket');
  await page.clock.install({ time: new Date('2026-12-23T09:00:00Z') });
  await page.clock.runFor(3000);
  await frame.screenshot({ path: path.join(shots(), 'ticket-viewer-1366x768-ru.png') });
  expect(errors).toEqual([]);
});

test('public Practice touch chord starts the same cast as real fingers', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-23T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('grandma');
  await page.locator('#lineup-p2').selectOption('boxer');
  await page.clock.pauseAt(new Date('2026-12-23T10:00:00Z'));
  await launch(page);
  await setDummy(page, 'idle');
  const control = (input: string) => page.locator(`.touch-controls [data-input="${input}"]`);
  const lightButton = control('light');
  await expect(lightButton).toBeVisible();
  const box = await lightButton.boundingBox();
  expect(box, 'the light button has a box').not.toBeNull();
  expect(box!.width, 'the light button width').toBeGreaterThanOrEqual(44);
  expect(box!.height, 'the light button height').toBeGreaterThanOrEqual(40);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (input: string, id = 1): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(input).boundingBox();
    expect(target, `${input} has a box`).not.toBeNull();
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const rightPoint = await center('right');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [rightPoint] });
  for (let i = 0; i < 600 && await gap(page) > 560; i++) await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(200);
  expect(await gap(page), 'the touch walk leaves the ticket room to fly').toBeGreaterThan(400);
  const backPoint = await center('left', 2);
  const forwardPoint = await center('right', 3);
  const lightPoint = await center('light', 4);
  const hp0 = await hpNow(page, 'worker');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [backPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forwardPoint] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await page.clock.runFor(60);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [lightPoint] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await actionBecomes(page, 'player', 'grandmaTicket');
  for (let i = 0; i < 20 && await attr(page, 'tickets') !== '1'; i++) await page.clock.runFor(50);
  for (let i = 0; i < 60 && await attr(page, 'tickets') !== '0'; i++) await page.clock.runFor(50);
  expect(await hpNow(page, 'worker'), 'the touch chord lands the same single contact').toBe(hp0 - 6);
  await page.locator('.arena-shell').screenshot({ path: path.join(shots(), 'ticket-touch-p1-360x800-ru.png') });
  expect(errors).toEqual([]);
});

/** Sample actual ink in the registered 410 × 452 frame, through the current camera.
 * The upper right serif distinguishes the printed 1 from its mirror. */
async function expectPrintedTicket(page: Page): Promise<void> {
  const samples = await arena(page).evaluate((element, height) => {
    const canvas = element as HTMLCanvasElement;
    const context = canvas.getContext('2d')!;
    const d = canvas.dataset;
    const red = (x: number, y: number) => {
      const px = (Number(d.ticketX) - Number(d.cameraLeft) + (x - 205) * .2) * Number(d.cameraScale);
      const py = (height - Number(d.cameraTop) + (y - 226) * .2) * Number(d.cameraScale);
      const rgb = context.getImageData(Math.round(px) - 1, Math.round(py) - 1, 3, 3).data;
      return rgb.reduce((sum, v, i) => sum + (i % 4 === 0 ? v : 0), 0) / 9;
    };
    return { paper: [red(35, 245), red(250, 22)], digits: [0, 125, 250].map(dx =>
      [red(106 + dx, 148), red(71 + dx, 240), red(47 + dx, 337)]) };
  }, combatData.arena.ground - combatData.projectile.ticket.launchHeight);
  for (const paper of samples.paper) expect(paper, JSON.stringify(samples)).toBeGreaterThan(180);
  for (const ink of samples.digits.flat()) expect(ink, JSON.stringify(samples)).toBeLessThan(110);
}

test('printed 111 stays whole in rightward flight and on pause', async ({ page }) => {
  await load(page, { p1: 'grandma', p2: 'boxer' });
  await launch(page);
  await setDummy(page, 'idle');
  await chord(page);
  for (let i = 0; i < 20 && await attr(page, 'tickets') !== '1'; i++) await page.clock.runFor(32);
  const x = Number(await attr(page, 'ticket-x'));
  await page.clock.runFor(96);
  expect(Number(await attr(page, 'ticket-x'))).toBeGreaterThan(x);
  await expectPrintedTicket(page);
  await page.keyboard.press('Escape');
  await page.clock.runFor(180);
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await expectPrintedTicket(page);
});

test('printed 111 reads left to right on the incoming Story ticket', async ({ page }) => {
  await page.addInitScript(() => {
    let seed = 13;
    Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    localStorage.setItem('mu-boxer.settings', JSON.stringify({ version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'queue' }));
  });
  await page.clock.install({ time: new Date('2026-12-29T04:00:00Z') });
  await page.goto(`${origin}/game.html`);
  await expect(page.locator('#continue')).toBeVisible();
  await page.clock.pauseAt(new Date('2026-12-29T05:00:00Z'));
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.clock.runFor(1820);
  for (let i = 0; i < 30 && await attr(page, 'tickets') !== '1'; i++) await page.clock.runFor(32);
  const x = Number(await attr(page, 'ticket-x'));
  await page.clock.runFor(96);
  expect(Number(await attr(page, 'ticket-x'))).toBeLessThan(x);
  await expectPrintedTicket(page);
});

test('flipping the viewer moves the ticket without reversing its print', async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(`${origin}/animations.html?char=grandma&id=grandmaTicket&out=hit&zoom=1&t=0.45`);
  const viewer = page.locator('#viewer-canvas');
  await expect(viewer).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  if (!await page.locator('#viewer-side').isVisible()) await page.locator('#viewer-settings summary').click();
  for (const side of [1, -1, 1]) {
    if (await viewer.getAttribute('data-side') !== String(side)) await page.locator('#viewer-side').click();
    await expect(viewer).toHaveAttribute('data-side', String(side));
    const ink = await viewer.evaluate((el, side) => {
      const canvas = el as HTMLCanvasElement;
      const ctx = canvas.getContext('2d')!;
      // Registered center at 54 ticks. Sample the flat tops of all three 1s.
      const center = side > 0 ? 925.67 : canvas.width - 925.67;
      return [-20, 5, 30].map(dx => {
        const data = ctx.getImageData(Math.round(center + dx) - 1, 333, 3, 3).data;
        return data.reduce((sum, v, i) => sum + (i % 4 === 0 ? v : 0), 0) / 9;
      });
    }, side);
    for (const v of ink) expect(v).toBeLessThan(110);
  }
});

test('a different sheet cannot silently fill the ticket window and a clean reload recovers', async ({ page }) => {
  test.setTimeout(90_000);
  await settings(page);
  await page.route('**/art/queue-ticket.webp', route =>
    route.fulfill({ path: path.resolve('public/art/fight/vfx/ticket.webp'), contentType: 'image/webp',
      headers: { 'cache-control': 'no-store' } }));
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('ПОВТОРИТЬ ЗАГРУЗКУ', { timeout: 30_000 });
  await expect(page.locator('#load-status')).toContainText('Повреждён список поз');
  await expect(arena(page)).not.toHaveAttribute('data-loaded', 'true');
  await page.unroute('**/art/queue-ticket.webp');
  const validSheet = page.waitForResponse(response => new URL(response.url()).pathname.endsWith('/art/queue-ticket.webp'));
  await page.locator('#start').click();
  expect((await validSheet).ok()).toBe(true);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
});
