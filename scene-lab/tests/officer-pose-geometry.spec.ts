import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { writeFileSync } from 'node:fs';
import { harness } from '../browser-harness.ts';
import { confirmArenaStep } from './versus-arena-step.ts';

/**
 * The Officer's registered pose geometry (#722) on the real versus host: the
 * standing launcher's high sweep lands on the drawn standing pose and whiffs
 * over the drawn crouch (11) and low guard (13) at the same 360-unit boundary,
 * while the low kick still reaches the crouch. Every assertion reads the pose
 * the Canvas actually drew while the billed hitboxes are on, and both facings
 * run the same contract.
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
  dev: { showHitboxes: true, combatCameraEnabled: false },
});

/** One versus launch with the Officer mirror and two human keyboard seats on the fake clock. */
async function openMirror(page: Page): Promise<void> {
  await page.addInitScript(payload => localStorage.setItem('mu-boxer.settings', payload), settings);
  await page.clock.install({ time: new Date('2026-12-14T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-14T10:00:00Z'));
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

/** Walks P1 forward until the pair stands at `target` units apart. */
async function approach(page: Page, target: number): Promise<void> {
  for (let i = 0; i < 120 && (await gap(page)) > target; i++) {
    await page.keyboard.down('KeyD');
    await page.clock.runFor(80);
    await page.keyboard.up('KeyD');
  }
  await page.clock.runFor(120);
  expect(await gap(page), 'P1 stands at the boundary').toBeLessThanOrEqual(target + 1);
}

/** Steps until the named seat's action clears. */
async function finishAction(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 80 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute(`data-${seat}-action`, '');
}

/** Runs the clock until the target is back on its feet in a standing or declared state pose. */
async function settle(page: Page): Promise<void> {
  for (let i = 0; i < 400; i++) {
    if ((await num(page, 'worker-y')) === 0 && ['0', '1', '11', '12', '13'].includes(await attr(page, 'worker-pose'))) return;
    await page.clock.runFor(20);
  }
  expect(await num(page, 'worker-y'), 'the target is back on the ground').toBe(0);
}

/** Plays P1's up + Light launcher and screenshots the drawn contact pose with its hitboxes. */
async function launchP1(page: Page, info: TestInfo, name: string, targetPose?: string): Promise<{ hit: boolean }> {
  const before = await hp(page, 'worker');
  const beforePose = await attr(page, 'worker-pose');
  expect(['0', '1', '11', '12', '13'], `${name}: the target is in a registered stance before the swing`).toContain(beforePose);
  if (targetPose) expect(beforePose, `${name}: the target holds its registered pose`).toBe(targetPose);
  await page.keyboard.down('KeyW');
  await page.clock.runFor(120);
  await tapKey(page, 'KeyJ');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'batonUpperStand');
  let metContact = false;
  for (let i = 0; i < 80; i++) {
    if ((await attr(page, 'player-pose')) === '33') {
      if (targetPose) expect(await attr(page, 'worker-pose'), `${name}: the swing meets the drawn target pose`).toBe(targetPose);
      await canvasShot(page, info, name);
      metContact = true;
      break;
    }
    await page.clock.runFor(10);
  }
  expect(metContact, `${name}: the drawn sweep pose is the registered frame 33`).toBe(true);
  await finishAction(page, 'player');
  await page.keyboard.up('KeyW');
  await page.clock.runFor(120);
  return { hit: (await hp(page, 'worker')) !== before };
}

async function canvasShot(page: Page, info: TestInfo, name: string): Promise<void> {
  const png = await page.evaluate(() => (document.querySelector('#arena') as HTMLCanvasElement).toDataURL('image/png'));
  writeFileSync(info.outputPath(`${name}-canvas.png`), Buffer.from(png.split(',')[1]!, 'base64'));
}

test('the launcher meets the standing drawing, whiffs over the drawn crouch and low guard, and the low kick reaches the crouch', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);

  // The known boundary: the standing drawing takes the authored 25 HP launch.
  await approach(page, 360);
  const standing = await launchP1(page, info, 'standing-launch-f360');
  expect(standing.hit, 'the standing drawing takes the swing at 360').toBe(true);
  expect(await hp(page, 'worker'), 'the standing target takes the authored 25 of 240').toBe(215);
  expect(await num(page, 'worker-y'), 'the valid contact launches the target').toBeGreaterThan(0);
  await settle(page);

  // A held crouch below the high band still draws crouch A (11) and takes nothing.
  await approach(page, 360);
  await page.keyboard.down('ArrowDown');
  await page.clock.runFor(200);
  expect(await attr(page, 'worker-pose'), 'P2 displays the registered crouch A').toBe('11');
  expect(await attr(page, 'worker-state-cel'), 'the diagnostics name the same registered crouch').toBe('11');
  const crouchHp = await hp(page, 'worker');
  const crouch = await launchP1(page, info, 'crouch-whiff-f360', '11');
  expect(crouch.hit, 'the high sweep passes over the drawn crouch').toBe(false);
  expect(await hp(page, 'worker'), 'the crouched target takes nothing').toBe(crouchHp);

  // The low guard A (13) keeps its own envelope and holds nothing above the swing.
  await page.keyboard.down('Numpad5');
  await page.clock.runFor(200);
  expect(await attr(page, 'worker-pose'), 'P2 displays the registered low guard A').toBe('13');
  expect(await attr(page, 'worker-state-cel'), 'the diagnostics name the same registered low guard').toBe('13');
  const guard = await launchP1(page, info, 'low-guard-whiff-f360', '13');
  expect(guard.hit, 'the high sweep passes over the drawn low guard').toBe(false);
  expect(await hp(page, 'worker'), 'the low guard takes nothing from the high sweep').toBe(crouchHp);
  await page.keyboard.up('Numpad5');
  await page.keyboard.up('ArrowDown');
  await page.clock.runFor(200);

  // The authored low line still reaches the drawn crouch: down + Lead Kick.
  await approach(page, 300);
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('KeyS');
  await page.clock.runFor(200);
  await tapKey(page, 'KeyN');
  await expect(arena(page)).toHaveAttribute('data-player-action', 'officerCrouchKick');
  for (let i = 0; i < 60 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(10);
  await expect(arena(page)).toHaveAttribute('data-player-action', '');
  expect(await hp(page, 'worker'), 'the low kick reaches the crouched drawing for the authored 13').toBe(crouchHp - 13);
  await canvasShot(page, info, 'low-kick-crouch-f300');
  await page.keyboard.up('KeyS');
  await page.keyboard.up('ArrowDown');
  expect(errors).toEqual([]);
});

test('the mirrored seat runs the same registered contract: the right-facing crouch whiffs under the P2 launcher', async ({ page }, info: TestInfo) => {
  test.skip(info.project.name !== 'desktop', 'two keyboard seats');
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await openMirror(page);
  await approach(page, 360);
  // P1 holds the crouch while P2 rises with the same up + Light launcher.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(200);
  expect(await attr(page, 'player-pose'), 'P1 displays the registered crouch A').toBe('11');
  const before = await hp(page, 'player');
  await page.keyboard.down('ArrowUp');
  await page.clock.runFor(120);
  await tapKey(page, 'Numpad7');
  await expect(arena(page)).toHaveAttribute('data-worker-action', 'batonUpperStand');
  for (let i = 0; i < 80; i++) {
    if ((await attr(page, 'worker-pose')) === '33') break;
    await page.clock.runFor(10);
  }
  expect(await attr(page, 'worker-pose'), 'P2 draws the registered sweep pose 33').toBe('33');
  expect(await attr(page, 'player-pose'), 'the left-facing crouch keeps drawing pose 11').toBe('11');
  await canvasShot(page, info, 'mirror-crouch-whiff-f360');
  await finishAction(page, 'worker');
  await page.keyboard.up('ArrowUp');
  await page.keyboard.up('KeyS');
  expect(await hp(page, 'player'), 'the left-facing crouch also clears the high sweep').toBe(before);
  expect(errors).toEqual([]);
});
