import { expect, test, type CDPSession, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { button as padButton, closeDistance, installPad, press as padPress, type PadWindow } from './gamepad-helpers.ts';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's standing rear-leg kick (#679) on the real hosts: the versus
 * two-human mirror gives both facings, a real held mid guard and a tip-range
 * whiff, and proves the granted standing Lead Kick answers with its own kick while the
 * Rear Kick button starts its own action; the standalone fight host answers the
 * standard pad and a real touch tap; the free-practice seat stages the Officer
 * and the DEV viewer exposes the same two-cel scene. The fake clock advances the
 * fixed model, so every assertion reads the authoritative arena diagnostics.
 */
const origin = harness.previewBase;
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const hp = async (page: Page, seat: 'player' | 'worker'): Promise<number> =>
  Number((await page.locator(`#${seat}-hp`).textContent())?.split('/')[0]?.trim());
const gap = async (page: Page): Promise<number> => (await num(page, 'worker-x')) - (await num(page, 'player-x'));

const settings = JSON.stringify({
  version: 1, locale: 'ru', soundEnabled: false, difficulty: 'warmup',
  dev: { showHitboxes: false, combatCameraEnabled: false },
});

/** One versus launch with the Officer mirror and two human keyboard seats on the fake clock. */
async function openMirror(page: Page): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator('#versus-card-officer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-ready-p2').click();
  await confirmArenaStep(page);
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'officer-officer');
  for (let i = 0; i < 100 && (await attr(page, 'phase')) !== 'countdown'; i++) await page.clock.runFor(100);
  await page.clock.runFor(3600);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.locator('#arena').focus();
}

/** Presses one keyboard button as a real key with a frame between down and up. */
async function tapKey(page: Page, code: string): Promise<void> {
  await page.keyboard.down(code);
  await page.clock.runFor(40);
  await page.keyboard.up(code);
  await page.clock.runFor(40);
}

/** Walks P1 forward until the pair is inside the named gap. */
async function walkToGap(page: Page, target: number): Promise<void> {
  for (let i = 0; i < 120 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  expect(await gap(page), 'P1 walked inside the requested gap').toBeLessThanOrEqual(target + 1);
}

/** Steps until the named seat's action clears. */
async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 80 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

/** Collects the distinct officer drawings displayed while the seat keeps its action. */
async function collectPoses(page: Page, seat: 'player' | 'worker', onPose?: (pose: number) => Promise<void>): Promise<number[]> {
  const poses: number[] = [];
  for (let i = 0; i < 100; i++) {
    if (i > 2 && (await attr(page, `${seat}-action`)) === '') break;
    const pose = Number(await attr(page, `${seat}-pose`));
    if (pose !== poses.at(-1)) {
      poses.push(pose);
      await onPose?.(pose);
    }
    await page.clock.runFor(10);
  }
  return poses;
}

async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

test('the rear kick: both facings, tip-range whiff, clean hit, mid guard and the distinct Lead Kick route', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // Opening: outside the rear kick's 601.3 px effective reach against the mirrored
  // stance, so the boot stops in the air.
  expect(await gap(page), 'the mirror opens outside the rear-kick reach').toBeGreaterThan(700);
  const openingHp = await hp(page, 'worker');
  const openingX = await num(page, 'player-x');
  await tapKey(page, 'KeyM');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  expect(await collectPoses(page, 'player', async pose => {
    if (pose === 1) await canvasShot(page, info, 'versus-p1-whiff');
  }), 'the rear kick draws the prepare, the contact and the prepare retract').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the opening whiff deals no damage').toBe(openingHp);
  expect(await num(page, 'player-x'), 'the rear kick keeps the root planted').toBe(openingX);

  // A tip-range whiff: stop just outside the mirrored stance's leading edge, so
  // the extended boot ends in the air instead of touching the target.
  await walkToGap(page, 620);
  expect(await gap(page), 'the tip-range whiff starts outside the boot overlap').toBeGreaterThan(601);
  const tipHp = await hp(page, 'worker');
  await tapKey(page, 'KeyM');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  const whiffPoses = await collectPoses(page, 'player', async pose => {
    if (pose === 1) await canvasShot(page, info, 'versus-p1-tip-whiff');
  });
  expect(whiffPoses, 'the tip-range kick still plays the whole clip').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the tip-range whiff deals no damage').toBe(tipHp);

  // Inside the reach the same press lands once, mid and heavy, without a knockdown.
  await walkToGap(page, 300);
  const beforeHit = await hp(page, 'worker');
  const xBefore = await num(page, 'player-x');
  await tapKey(page, 'KeyM');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  const poses = await collectPoses(page, 'player', async pose => {
    if (pose === 1) await canvasShot(page, info, 'versus-p1-contact');
  });
  expect(poses, 'the rear kick plays the prepare, the contact and the retract').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  expect(await hp(page, 'worker')).toBe(beforeHit - 21);
  expect(await num(page, 'player-x'), 'the kick keeps the root planted').toBe(xBefore);
  expect(await attr(page, 'worker-reaction'), 'a clean hit is the heavy reaction').toBe('heavy');
  expect(await num(page, 'worker-y'), 'a clean hit never knocks down').toBe(0);

  // The granted Lead Kick starts its own front kick; the declared Rear Kick
  // button keeps starting its own action afterwards. The rear kick's push left
  // the pair outside the shorter front kick, so walk back inside its reach.
  await walkToGap(page, 240);
  const silentHp = await hp(page, 'worker');
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerLeadKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the front kick resolves its own contact').toBeLessThan(silentHp);
  await tapKey(page, 'KeyM');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  await finishAction(page, 'player');

  // A held mid guard blocks the kick without health damage.
  await walkToGap(page, 300);
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'true');
  const guarded = await hp(page, 'worker');
  await tapKey(page, 'KeyM');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the mid guard keeps the health').toBe(guarded);
  await canvasShot(page, info, 'versus-p1-mid-guard');
  await page.keyboard.up('Numpad5');
  await page.clock.runFor(120);

  // The mirrored left-facing seat: Numpad3 kicks and lands on P1.
  await walkToGap(page, 300);
  const beforeLeft = await hp(page, 'player');
  const leftX = await num(page, 'worker-x');
  await tapKey(page, 'Numpad3');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'officerRearKick');
  expect(await collectPoses(page, 'worker', async pose => {
    if (pose === 1) await canvasShot(page, info, 'versus-p2-contact');
  }), 'the mirrored kick draws the same two cels').toEqual([0, 1, 0]);
  await finishAction(page, 'worker');
  expect(await hp(page, 'player')).toBe(beforeLeft - 21);
  expect(await attr(page, 'player-reaction'), 'the mirrored hit is the heavy reaction').toBe('heavy');
  expect(await num(page, 'worker-x'), 'the mirrored kick keeps the root planted').toBe(leftX);

  expect(errors).toEqual([]);
});

test('the standalone fight host answers the pad and a real touch rear-kick button', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'pointer and controlled pad routes');
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await installPad(page);
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/fight.html?renderScale=0.25`);
  await page.locator('#lineup-p1').selectOption('officer');
  await expect(page.locator('#start')).toHaveText(/НАЧАТЬ БОЙ/, { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await page.locator('#start').click();
  await page.clock.runFor(1800);
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true');
  await page.locator('.arena-shell').focus();

  // Standard pad: the Rear Kick button (3) alone starts the standing kick.
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(0, false));
  await page.clock.runFor(120);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(3, true));
  await page.clock.runFor(80);
  await page.evaluate(() => (window as unknown as PadWindow)['__pad'].setButton(3, false));
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  const padPoses = await collectPoses(page, 'player');
  expect(padPoses, 'the pad plays the whole rear kick').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  await page.clock.runFor(200);

  // A real touch tap on the declared panel button starts the same action.
  const rearBox = await page.locator('button[data-input="rearKick"]').boundingBox();
  expect(rearBox, 'the touch panel exposes the Rear Kick button').toBeTruthy();
  const rearPoint = { x: rearBox!.x + rearBox!.width / 2, y: rearBox!.y + rearBox!.height / 2 };
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...rearPoint, id: 1 }] });
  await page.clock.runFor(40);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  const touchPoses = await collectPoses(page, 'player');
  expect(touchPoses, 'the touch tap plays the whole rear kick').toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  await canvasShot(page, info, 'fight-touch-rear-kick');
  expect(errors).toEqual([]);
});

/** Loads practice and leaves a running free session with the Officer driven. */
async function openFreePracticeOfficer(page: Page): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/practice.html?lang=ru&renderScale=0.25`);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  for (let i = 0; i < 100 && (await attr(page, 'practice-mode')) !== 'free'; i++) await page.clock.runFor(20);
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-player=officer]').click();
  for (let i = 0; i < 100 && (await attr(page, 'free-player')) !== 'officer'; i++) await page.clock.runFor(20);
  const resume = page.locator('#resume');
  if (await resume.isVisible()) await resume.click();
  await page.clock.runFor(150);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
}

/** Holds a button down through Chrome's touch pipeline; the finger stays down until lifted. */
function holdTouch(page: Page, cdp: CDPSession) {
  const held: { x: number; y: number; id: number }[] = [];
  let nextId = 1;
  const send = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });
  const centre = async (selector: string) => {
    const locator = page.locator(selector);
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    expect(box, `${selector} has a box`).not.toBeNull();
    const point = { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
    const hit = await page.evaluate(({ x, y, selector }) =>
      !!document.elementFromPoint(x, y)?.closest(`[data-input]`)?.matches(selector), { ...point, selector });
    expect(hit, `${selector} is the hit target at its centre`).toBe(true);
    return point;
  };
  return {
    centre,
    async down(selector: string): Promise<number> {
      const point = { ...(await centre(selector)), id: nextId++ };
      await send('touchStart', [...held, point]);
      held.push(point);
      return point.id;
    },
    async lift(id: number): Promise<void> {
      const index = held.findIndex(point => point.id === id);
      expect(index, `finger ${id} is still held`).toBeGreaterThanOrEqual(0);
      const [point] = held.splice(index, 1);
      await send('touchEnd', [point!]);
    },
  };
}

test('the held crouch refuses the rear kick from the keyboard in Free Practice', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openFreePracticeOfficer(page);
  await page.locator('#arena').focus();
  // Bring the pair inside the kick's reach on the idle dummy.
  await walkToGap(page, 300);
  const before = await hp(page, 'worker');
  // Hold Down, then press Rear Kick: no action, no execution id, no buffered kick.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyM');
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await expect(arena(page)).toHaveAttribute('data-buffered', '');
  // Releasing Down without a fresh press starts nothing, even past the buffer window.
  await page.keyboard.up('KeyS');
  await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await expect(arena(page)).toHaveAttribute('data-buffered', '');
  // The same button from the stance starts the kick and lands one 21-HP mid hit.
  await tapKey(page, 'KeyM');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'one fresh standing press takes 21').toBe(before - 21);
  expect(errors).toEqual([]);
});

test('the held crouch refuses the rear kick from the Standard pad and a real touch hold', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'pointer and controlled pad routes');
  test.setTimeout(210_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await installPad(page);
  await openFreePracticeOfficer(page);
  await page.locator('#arena').focus();
  // Claim the seat for the Standard pad: its neutral South press only readies it.
  await padPress(page, 0);
  await expect(arena(page)).toHaveAttribute('data-pad', 'ready');
  await closeDistance(page, 300);
  await page.clock.runFor(150);

  // Standard pad: hold Down (d-pad 13) and press Rear Kick (3).
  let before = await hp(page, 'worker');
  await padButton(page, 13, true);
  await padPress(page, 3);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await expect(arena(page)).toHaveAttribute('data-buffered', '');
  await padButton(page, 13, false);
  await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await expect(arena(page)).toHaveAttribute('data-buffered', '');
  await padPress(page, 3);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'the pad standing press lands the 21-HP kick').toBe(before - 21);

  // Touch: hold the on-screen Down with one finger and tap Rear Kick with another.
  const cdp = await page.context().newCDPSession(page);
  const finger = holdTouch(page, cdp);
  const down = await finger.down('.practice-page > .touch-controls [data-input="down"]');
  await page.clock.runFor(80);
  const rear = await finger.down('.practice-page > .touch-controls [data-input="rearKick"]');
  await page.clock.runFor(80);
  expect(await attr(page, 'player-action'), 'the held tap starts nothing before the lift').toBe('');
  await finger.lift(rear);
  await page.clock.runFor(80);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await expect(arena(page)).toHaveAttribute('data-buffered', '');
  await finger.lift(down);
  await page.clock.runFor(300);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  await expect(arena(page)).toHaveAttribute('data-buffered', '');
  before = await hp(page, 'worker');
  const fresh = await finger.down('.practice-page > .touch-controls [data-input="rearKick"]');
  await page.clock.runFor(40);
  await finger.lift(fresh);
  await page.clock.runFor(60);
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  await finishAction(page, 'player');
  expect(await hp(page, 'worker'), 'one fresh standing tap takes 21').toBe(before - 21);
  expect(errors).toEqual([]);
});

test('the Officer practice seat stages the rear kick and its guide row', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard route');
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/practice.html?lang=ru`);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-13T10:00:00Z'));
  // Stage the Officer in free practice and inspect the same guide the pause shows.
  await page.keyboard.press('Escape');
  await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
  for (let i = 0; i < 100 && (await attr(page, 'practice-mode')) !== 'free'; i++) await page.clock.runFor(20);
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-setup button[data-player=officer]').click();
  for (let i = 0; i < 100 && (await attr(page, 'free-player')) !== 'officer'; i++) await page.clock.runFor(20);
  // The kept-open setup (#1009): the selection stays in the pause; one resume
  // returns to the running session the guide inspection continues from.
  await expect(arena(page)).toHaveAttribute('data-phase', 'paused');
  await page.locator('#resume').click();
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-player-character', 'officer');
  await page.keyboard.press('Escape');
  await page.locator('#practice-free-guide').click();
  const guide = page.locator('#practice-free-guide-list');
  await expect(guide).toBeVisible();
  await expect(guide).toContainText('ПРЯМОЙ ЗАДНЕЙ НОГОЙ');
  await expect(guide).toContainText('M');
  await page.locator('#resume').click();
  await page.clock.runFor(120);
  // Close in and perform the standing kick with the real key.
  await walkToGap(page, 300);
  await tapKey(page, 'KeyM');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerRearKick');
  expect(await collectPoses(page, 'player', async pose => {
    if (pose === 1) await canvasShot(page, info, 'practice-officer-contact');
  })).toEqual([0, 1, 0]);
  await finishAction(page, 'player');
  await expect(arena(page)).toHaveAttribute('data-player-pose', /^[01]$/);
  expect(errors).toEqual([]);
});

test('the DEV animation viewer plays the same rear-kick scene', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'viewer deep link');
  await page.clock.install({ time: new Date('2026-12-13T09:00:00Z') });
  await page.goto(`${origin}/animations.html?char=officer&id=officerRearKick`);
  const frame = page.locator('#viewer-canvas');
  await expect(frame).toHaveAttribute('data-scene', 'officer:officerRearKick:hit');
  await expect(frame).toHaveAttribute('data-sprite', /officerRearKick-/);
  await expect(page.locator('#viewer-char')).toHaveValue('officer');
  await expect(page.locator('#viewer-canvas')).toBeVisible();
});
