import { expect, test, type Page } from '@playwright/test';
import { installPad, type PadWindow } from './gamepad-helpers.ts';
import { openVersus } from './versus-ko-drive.ts';
import { pinRoundSeed } from './round-seed.ts';

/**
 * Browser acceptance of the side-change dash (#441): the real game command through the
 * real device paths of the fight page, and the side change it produces in the model.
 *
 * Devices: the keyboard case sends real `keydown`/`keyup` events, the touch case sends real
 * multi-touch pointer events through the DevTools protocol, and the pad case drives the
 * page's own `navigator.getGamepads` reader with a Standard-mapping snapshot — the same
 * emulation the other pad specs use, not a physical controller.
 */
const arena = (page: Page): ReturnType<Page['locator']> => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const order = async (page: Page): Promise<number> => Math.sign((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hp = async (page: Page, who: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${who}-hp`).textContent())?.split('/')[0]?.trim());

async function openFight(page: Page, withPad = false): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  if (withPad) await installPad(page);
  await page.clock.install({ time: new Date('2026-12-08T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.clock.pauseAt(new Date('2026-12-08T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').focus();
  return errors;
}

/** One device's hold of a direction and its fresh «dodge» press. */
interface Device {
  name: string;
  hold(page: Page, direction: 'left' | 'right'): Promise<void>;
  release(page: Page, direction: 'left' | 'right'): Promise<void>;
  dodge(page: Page): Promise<void>;
}

const keyboard: Device = {
  name: 'keyboard',
  async hold(page, direction) { await page.keyboard.down(direction === 'left' ? 'KeyA' : 'KeyD'); },
  async release(page, direction) { await page.keyboard.up(direction === 'left' ? 'KeyA' : 'KeyD'); },
  async dodge(page) { await page.keyboard.down('KeyU'); await page.clock.runFor(40); await page.keyboard.up('KeyU'); },
};

/** Real multi-touch through the DevTools protocol: the direction and the dodge button at once. */
interface TouchSession { client: { send(method: string, params: unknown): Promise<unknown> }; point: { x: number; y: number; width: number; height: number } }
const touchSessions = new WeakMap<Page, TouchSession>();
const touchPoint = (box: { x: number; y: number; width: number; height: number }, id: number) => ({
  x: box.x + box.width / 2, y: box.y + box.height / 2, id,
});
const touch: Device = {
  name: 'touch',
  async hold(page, direction) {
    const point = await page.locator(`[data-input="${direction}"]`).boundingBox();
    expect(point, 'the touch direction button is on screen').not.toBeNull();
    const client = await page.context().newCDPSession(page);
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [touchPoint(point!, 1)] });
    touchSessions.set(page, { client, point: point! });
    await page.clock.runFor(40);
  },
  async release(page) {
    await touchSessions.get(page)?.client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(20);
  },
  async dodge(page) {
    const session = touchSessions.get(page);
    const button = await page.locator('[data-input="dodge"]').boundingBox();
    expect(session, 'a touch direction is held').toBeDefined();
    expect(button, 'the touch dodge button is on screen').not.toBeNull();
    await session!.client.send('Input.dispatchTouchEvent', {
      type: 'touchStart', touchPoints: [touchPoint(session!.point, 1), touchPoint(button!, 2)],
    });
    await page.clock.runFor(60);
    await session!.client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [touchPoint(session!.point, 1)] });
  },
};

const pad: Device = {
  name: 'pad',
  async hold(page, direction) {
    await page.evaluate(([index]) => (window as unknown as PadWindow).__pad.setButton(index as number, true), [direction === 'left' ? 14 : 15]);
    await page.clock.runFor(40);
  },
  async release(page, direction) {
    await page.evaluate(([index]) => (window as unknown as PadWindow).__pad.setButton(index as number, false), [direction === 'left' ? 14 : 15]);
    await page.clock.runFor(20);
  },
  async dodge(page) {
    await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(7, true, 1));
    await page.clock.runFor(60);
    await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(7, false, 0));
  },
};

/** Walks the Boxer into its wall with real input. */
async function walkToWall(page: Page, device: Device, wall: 'left' | 'right'): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const x = await num(page, 'player-x');
    if ((wall === 'left' && x <= 216) || (wall === 'right' && x >= 1384)) break;
    await device.hold(page, wall);
    await page.clock.runFor(120);
  }
  await device.release(page, wall);
}

/** Waits until the Worker stands inside the dash reach, whatever it does meanwhile. */
async function waitForReach(page: Page, limit = 120): Promise<void> {
  for (let i = 0; i < limit; i++) {
    if (Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x'))) <= 300) return;
    await page.clock.runFor(60);
  }
}

/**
 * One escape from a wall: the Boxer waits at its wall, the Worker comes into reach, and the
 * dash command sends the Boxer past it. The attempt is retried while the Boxer is stunned.
 */
async function escapeFromWall(page: Page, device: Device, wall: 'left' | 'right'): Promise<{ started: boolean; before: number; hpAtDash: number }> {
  const before = await order(page);
  const toward: 'left' | 'right' = wall === 'left' ? 'right' : 'left';
  for (let attempt = 0; attempt < 16; attempt++) {
    await waitForReach(page, 40);
    await device.hold(page, toward);
    await page.clock.runFor(40);
    await device.dodge(page);
    for (let i = 0; i < 10; i++) {
      if ((await attr(page, 'player-dash')) !== '') return { started: true, before, hpAtDash: await hp(page, 'player') };
      await page.clock.runFor(30);
    }
    await device.release(page, toward);
    await page.clock.runFor(200);
  }
  return { started: false, before, hpAtDash: await hp(page, 'player') };
}

/** Lets the dash finish and reports the order and HP right when it is over. */
async function settle(page: Page): Promise<{ after: number; hpAfter: number; dash: string }> {
  for (let i = 0; i < 80 && (await attr(page, 'player-dash')) !== ''; i++) await page.clock.runFor(30);
  return { after: await order(page), hpAfter: await hp(page, 'player'), dash: await attr(page, 'player-dash') };
}

for (const device of [keyboard, pad, touch] as const) {
  test(`the dash command on ${device.name} escapes a wall and really swaps sides`, async ({ page }) => {
    test.skip(device.name === 'touch' && !(await page.evaluate(() => matchMedia('(pointer: coarse), (max-width: 900px)').matches)), 'the touch panel needs the touch layout');
    test.setTimeout(180_000);
    await pinRoundSeed(page);
    const errors = await openFight(page, device.name === 'pad');
    if (device.name === 'pad') {
      await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, true));
      await page.clock.runFor(60);
      await page.evaluate(() => (window as unknown as PadWindow).__pad.setButton(0, false));
      await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
    }
    for (const wall of ['left', 'right'] as const) {
      await walkToWall(page, device, wall);
      const escape = await escapeFromWall(page, device, wall);
      expect(escape.started, `${wall} wall: the dash command started a dash`).toBe(true);
      const result = await settle(page);
      expect(result.after, `${wall} wall: the Boxer ended on the other side`).toBe(-escape.before);
      expect(result.dash, 'the dash is over').toBe('');
      expect(result.hpAfter, 'a clean dash costs no HP').toBe(escape.hpAtDash);
    }
    expect(errors, errors.join('; ')).toEqual([]);
  });
}

test('a clamped CPU worker escapes its wall under real keyboard pressure', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await openFight(page);
  // Drive the Boxer into the Worker's corner and keep jabbing with the real key.
  let escaped = false;
  for (let i = 0; i < 400 && !escaped; i++) {
    const x = await num(page, 'player-x'), workerX = await num(page, 'worker-x');
    if (x < workerX - 150) await page.keyboard.down('KeyD'); else await page.keyboard.up('KeyD');
    if (i % 6 === 0) { await page.keyboard.down('KeyJ'); await page.clock.runFor(40); await page.keyboard.up('KeyJ'); }
    await page.clock.runFor(60);
    if ((await attr(page, 'worker-dash')) !== '') escaped = true;
  }
  await page.keyboard.up('KeyD');
  expect(escaped, 'the pinned Worker tried the dash').toBe(true);
  for (let i = 0; i < 120 && (await attr(page, 'worker-dash')) !== ''; i++) await page.clock.runFor(30);
  expect(errors, errors.join('; ')).toEqual([]);
});

test('a retreating opponent is not snapped on the dash exit, through both keyboard seats', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  test.setTimeout(180_000);
  await openVersus(page, 'ru');
  // P1 walks the Boxer into the dash reach with its own key; P2 then holds Right to retreat.
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 200 && (await num(page, 'worker-x')) - (await num(page, 'player-x')) > 230; i++) await page.clock.runFor(20);
  const before = await order(page);
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyU');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyU');
  await page.keyboard.up('KeyD');
  // The exit used to move the retreating Worker 39 px against its own input in one step.
  let previousWorker = await num(page, 'worker-x'), maxBackward = 0, swapped = false, gapAfter = 0;
  for (let i = 0; i < 160 && !swapped; i++) {
    await page.clock.runFor(8);
    const worker = await num(page, 'worker-x'), player = await num(page, 'player-x');
    maxBackward = Math.max(maxBackward, previousWorker - worker);
    previousWorker = worker;
    gapAfter = Math.abs(worker - player);
    swapped = Math.sign(worker - player) === -before && gapAfter >= 140 - 1e-6;
  }
  await page.keyboard.up('ArrowRight');
  expect(swapped, 'the Boxer passed the retreating Worker and the pair settled apart').toBe(true);
  expect(maxBackward, `the retreating Worker never jumps against its input: ${maxBackward} px`).toBeLessThanOrEqual(20);
});

test('a retreating opponent is not snapped when the dash recovery expires against the wall, through both keyboard seats', async ({ page }, info) => {
  test.skip(info.project.name === 'mobile', 'desktop keyboard route');
  test.setTimeout(180_000);
  await openVersus(page, 'ru');
  // Both seats walk into the issue's reproduction spot: P2 near the right wall, P1 in dash reach.
  await page.keyboard.down('ArrowRight');
  for (let i = 0; i < 400 && (await num(page, 'worker-x')) < 1210; i++) await page.clock.runFor(8);
  await page.keyboard.up('ArrowRight');
  await page.clock.runFor(40);
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 400 && (await num(page, 'worker-x')) - (await num(page, 'player-x')) > 320; i++) await page.clock.runFor(8);
  await page.keyboard.up('KeyD');
  await page.clock.runFor(40);
  const before = await order(page);
  // P2 keeps retreating into the wall; P1 dashes through; P2 presses its own dodge about 200 ms in.
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(8);
  await page.keyboard.down('KeyD');
  await page.clock.runFor(8);
  await page.keyboard.down('KeyU');
  // The recovery expires on a still overlapped pair: the one-step layout used to close the
  // remaining gap at once, which moved the retreating P2 from 1263.6 to 1245 against its input.
  // A rendered sample covers at most two model steps, so the gap may grow by two settle budgets.
  const budget = 2 * 900 / 120 + .5;
  let previousGap = Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x'))), maxGrowth = 0, minGap = previousGap;
  let crossed = false, settled = false;
  for (let i = 0; i < 400 && !settled; i++) {
    await page.clock.runFor(8);
    if (i === 24) await page.keyboard.down('NumpadDecimal');
    if (i === 28) await page.keyboard.up('NumpadDecimal');
    if (i === 6) await page.keyboard.up('KeyD');
    const worker = await num(page, 'worker-x'), player = await num(page, 'player-x'), gap = Math.abs(worker - player);
    maxGrowth = Math.max(maxGrowth, gap - previousGap);
    previousGap = gap; minGap = Math.min(minGap, gap);
    crossed ||= Math.sign(worker - player) === -before;
    settled = crossed && gap >= 140 - 1e-6;
  }
  await page.keyboard.up('KeyU');
  await page.keyboard.up('ArrowRight');
  expect(minGap, 'the bodies really crossed inside the dash').toBeLessThan(100);
  expect(settled, 'the pair reaches the body gap after the dash').toBe(true);
  expect(await order(page), 'the dasher really passed the retreating opponent').toBe(-before);
  expect(maxGrowth, `the leftover overlap separates at the bounded speed: ${maxGrowth} px between samples`).toBeLessThanOrEqual(budget);
const player = await num(page, 'player-x'), worker = await num(page, 'worker-x');
  expect(player, 'the dasher stays inside the arena').toBeGreaterThanOrEqual(215);
  expect(player, 'the dasher stays inside the arena').toBeLessThanOrEqual(1385);
  expect(worker, 'the opponent stays inside the arena').toBeGreaterThanOrEqual(215);
  expect(worker, 'the opponent stays inside the arena').toBeLessThanOrEqual(1385);
});

/**
 * The #770 reproduction ground: the training fight keeps the Worker dummy idle at its
 * spawn, and the paused clock holds every model update while the keys are laid in, so
 * the press and the direction land in strictly ordered updates like on a real keyboard.
 */
async function openTrainingFight(page: Page, lineup: 'boxer' | 'worker' = 'boxer'): Promise<string[]> {
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.clock.install({ time: new Date('2026-12-08T09:00:00Z') });
  await page.goto('./fight.html');
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption(lineup);
  await page.locator('#training-mode').check();
  await page.clock.pauseAt(new Date('2026-12-08T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('.arena-shell').focus();
  return errors;
}

/** Walks the Boxer into the issue's reach band and leaves the direction released. */
async function walkToReach(page: Page, gap = 264): Promise<void> {
  for (let i = 0; i < 120; i++) {
    const current = Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
    if (current <= gap) return;
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
    await page.clock.runFor(20);
  }
}

test('the dodge press keeps the direction held when it was pressed, whatever the next update holds (#770)', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await openTrainingFight(page);
  await walkToReach(page);
  const gap = Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
  expect(gap, 'the Boxer stands in the dash reach for both sequences').toBeLessThanOrEqual(330);

  // (a) With the clock stopped, tap U from neutral, then hold D before the next update:
  // the Boxer back-dodges, it does not dash past the Worker.
  await page.keyboard.down('KeyU');
  await page.keyboard.down('KeyD');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-dash'), 'the late direction does not turn the press into a dash').toBe('');
  expect(Number(await attr(page, 'player-dodge')), 'the press back-dodges').toBeGreaterThan(0);
  await page.keyboard.up('KeyU');
  await page.keyboard.up('KeyD');
  for (let i = 0; i < 40; i++) {
    await page.clock.runFor(50);
    expect(await attr(page, 'player-dash'), 'the stale press never starts a dash on a later update').toBe('');
  }
  expect(await order(page), 'the back dodge leaves the side alone').toBe(1);

  // (b) From the original position, hold D before tapping U, then release D before the
  // next update: the Boxer dashes through, it does not back-dodge.
  for (let i = 0; i < 60 && Number(await attr(page, 'player-dodge')) > 0; i++) await page.clock.runFor(50);
  while (Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x'))) > 300) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
    await page.clock.runFor(20);
  }
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyU');
  await page.keyboard.up('KeyD');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-dash'), 'the released direction does not turn the press into a back dodge').not.toBe('');
  expect(Number(await attr(page, 'player-dodge')), 'no back dodge beside the dash').toBe(0);
  await page.keyboard.up('KeyU');
  for (let i = 0; i < 120 && (await attr(page, 'player-dash')) !== ''; i++) await page.clock.runFor(50);
  expect(await order(page), 'the dash passed the Worker and the sides swapped').toBe(-1);
  expect(errors, errors.join('; ')).toEqual([]);
});

test('holding the dodge key never repeats the dash (#770)', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await openTrainingFight(page);
  await walkToReach(page);
  // The passing control: the direction held through the update dashes.
  await page.keyboard.down('KeyD');
  await page.keyboard.down('KeyU');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-dash'), 'the direction held through the update dashes').not.toBe('');
  // The key stays held through the whole cooldown: one press, exactly one dash.
  let started = 0, live = false;
  for (let i = 0; i < 60; i++) {
    await page.clock.runFor(50);
    const dash = await attr(page, 'player-dash');
    if (dash !== '' && !live) { live = true; started++; }
    if (dash === '') live = false;
  }
  expect(started, 'one dodge press starts exactly one dash').toBe(1);
  await page.keyboard.up('KeyU');
  await page.keyboard.up('KeyD');
  expect(errors, errors.join('; ')).toEqual([]);
});

test('a neutral dodge press answers nothing on the Worker seat, even when the direction arrives late (#770)', async ({ page }) => {
  test.setTimeout(180_000);
  const errors = await openTrainingFight(page, 'worker');
  await walkToReach(page);
  // The press is made from neutral; the Worker grants no back dodge and no dash.
  await page.keyboard.down('KeyU');
  await page.clock.runFor(120);
  expect(await attr(page, 'player-dash'), 'no dash away from the opponent').toBe('');
  expect(Number(await attr(page, 'player-dodge')), 'the Worker keeps no back dodge').toBe(0);
  expect(await attr(page, 'player-action'), 'no action of any kind').toBe('');
  // A direction that arrives after the press cannot turn it into the dash.
  await page.keyboard.down('KeyD');
  for (let i = 0; i < 20; i++) {
    await page.clock.runFor(50);
    expect(await attr(page, 'player-dash'), 'the late direction never starts the Worker dash').toBe('');
    expect(await attr(page, 'player-action'), 'the stale press stays an answer of nothing').toBe('');
  }
  await page.keyboard.up('KeyU');
  await page.keyboard.up('KeyD');
  expect(errors, errors.join('; ')).toEqual([]);
});

test.describe('direct Worker dash', () => {
  test.use({ hasTouch: true });

  test('a single touch crosses either way and a refused tap never queues a dash', async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width: 844, height: 390 });
    const errors = await openTrainingFight(page, 'worker');
    const dash = page.locator('[data-input="dodge"]');
    await expect(dash).toHaveText('РЫВОК');
    const refusedTap = async () => {
      await expect(dash).toHaveAttribute('aria-disabled', 'true');
      const box = await dash.boundingBox();
      expect(box).not.toBeNull();
      const { x, y } = touchPoint(box!, 1);
      await page.touchscreen.tap(x, y);
      await page.clock.runFor(64);
      expect(await attr(page, 'player-dash')).toBe('');
    };
    await refusedTap();
    await walkToReach(page);
    for (const before of [1, -1]) {
      expect(await order(page)).toBe(before);
      await expect(dash).toHaveAttribute('aria-disabled', 'false');
      await dash.tap();
      await page.clock.runFor(48);
      expect(await attr(page, 'player-dash')).not.toBe('');
      expect((await settle(page)).after).toBe(-before);
      await refusedTap();
      await page.clock.runFor(1100);
      expect(await attr(page, 'player-dash')).toBe('');
      expect(await order(page)).toBe(-before);
    }
    await page.keyboard.down('KeyD');
    await page.clock.runFor(1800);
    await page.keyboard.up('KeyD');
    expect(await num(page, 'worker-x')).toBeGreaterThan(1235);
    await refusedTap();
    expect(errors).toEqual([]);
  });
});
