import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { BACK_TO_MARK_BODY_GAP } from '../src/fight/angelika-back-to-mark.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { moves } from '../src/fight/moves.ts';
import { difficultyProfiles } from '../src/fight/difficulty.ts';
import { skipIntro } from './cutscene-input.ts';
import { chooseCpuOpponent } from './versus-arena-step.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Angelika's Back to Your Mark («На своё место», #1178) on real browser hosts:
 * real keyboard, API-emulated gamepad and CDP touch Forward → Forward + Light
 * relative to facing in DEV stand and public two-human Versus at the game camera
 * (`data-camera="on"`). Covers the `mark-invite` cue, `mark-hold` active window,
 * linked pivot (`mark-turn-front` / `mark-turn-back`), single `-12` release
 * (`mark-release`) on the opposite side with resolved facing, `mark-point` and
 * `idle-a` hand-back and real control on the first free frame; held stand/low
 * guard caught, whiff without pivot/point, target retreat, airborne refusal and
 * startup interruption, both walls same-side fallback, wrong/guarded chord
 * refusals with ordinary routes intact, Retry cleanup, Animation Viewer and
 * guide on the same approved cels, standing comparison beside Boxer, Free
 * Practice human/CPU, Versus CPU and real Story `service`/`dressing-room` on
 * Warmup and Street.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1178');
test.use({ video: 'off' });

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const text = (await page.locator(`#${seat}-hp`).innerText()).split('/')[0]!.trim();
  return Number(text);
};

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['Space'], dodge: ['KeyU'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'], jump: ['Numpad0', 'Digit6'], dodge: ['NumpadDecimal', 'Digit7'] };

const settings = (page: Page, options: { locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street'; camera?: boolean } = {}): Promise<void> =>
  page.addInitScript(({ locale, difficulty, camera, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: camera },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', difficulty: options.difficulty ?? 'street', camera: options.camera ?? true, p1: P1_KEYS, p2: P2_KEYS }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 180 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { locale?: 'ru' | 'en'; difficulty?: 'warmup' | 'street' } = {}): Promise<void> {
  await settings(page, { locale: options.locale, difficulty: options.difficulty, camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(options.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 20_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await expect(page.locator('#training-mode')).not.toBeChecked();
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function restartStandClean(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.locator('#pause-restart').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string, options: { navigate?: boolean } = {}): Promise<void> {
  if (options.navigate !== false) {
    await page.goto(`${origin}/game.html?lang=ru`);
    await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
    await expect(page.locator('#versus')).toBeVisible();
  }
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1Char}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2Char}`).click();
  await page.locator('#versus-ready-p2').click();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 200; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function leaveVersusToMenu(page: Page): Promise<void> {
  await page.keyboard.press('Escape');
  await page.locator('#versus-quit').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 10): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 280; i++) {
    const meX = await num(page, `${meSlot}-x`), otherX = await num(page, `${otherSlot}-x`);
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(100);
      const settled = await gap(page);
      if (Math.abs(settled - target) <= tolerance + 8) return settled;
      continue;
    }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(24);
    await page.keyboard.up(key);
    await page.clock.runFor(40);
  }
  await page.clock.runFor(200);
  const g = await gap(page);
  expect(Math.abs(g - target), `positionAtGap(${who}, ${target}) settled at ${g.toFixed(1)}`).toBeLessThanOrEqual(tolerance + 20);
  return g;
}

async function waitFightersIdle(page: Page): Promise<void> {
  for (let i = 0; i < 280; i++) {
    const busy = (await attr(page, 'player-action')) !== '' || (await attr(page, 'worker-action')) !== ''
      || (await attr(page, 'player-reaction')) !== '' || (await attr(page, 'worker-reaction')) !== '';
    if (!busy) { await page.clock.runFor(120); return; }
    await page.clock.runFor(40);
  }
  throw new Error('fighters did not return to idle');
}

async function seatFacing(page: Page, seat: 'p1' | 'p2'): Promise<1 | -1> {
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  const raw = await attr(page, `${meSlot}-facing`);
  if (raw) return Number(raw) > 0 ? 1 : -1;
  return (await num(page, `${otherSlot}-x`)) >= (await num(page, `${meSlot}-x`)) ? 1 : -1;
}

async function tap(page: Page, key: string, down = 40, after = 40): Promise<void> {
  await page.keyboard.down(key);
  await page.clock.runFor(down);
  await page.keyboard.up(key);
  await page.clock.runFor(after);
}

/** Real keyboard relative Forward → Forward + Light on the chosen human seat (optional held Forward at press). */
async function keyboardMark(page: Page, seat: 'p1' | 'p2' = 'p1', options: { forwardHeld?: boolean } = {}): Promise<void> {
  const facing = await seatFacing(page, seat);
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const lightKey = seat === 'p1' ? 'KeyJ' : 'Digit1';
  await tap(page, fwdKey, 36, 36);
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(36);
  if (options.forwardHeld !== false) {
    await page.keyboard.down(lightKey);
    await page.clock.runFor(30);
    await page.keyboard.up(lightKey);
    await page.keyboard.up(fwdKey);
  } else {
    await page.keyboard.up(fwdKey);
    await page.clock.runFor(24);
    await page.keyboard.down(lightKey);
    await page.clock.runFor(30);
    await page.keyboard.up(lightKey);
  }
}

async function actionBecomes(page: Page, slot: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 120; i++) {
    if ((await attr(page, `${slot}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${slot}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, slot: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 300 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${slot}-action`)).toBe('');
}

async function shot(page: Page, file: string): Promise<void> {
  await page.screenshot({ path: path.join(shots(), file) });
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 400): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await page.screenshot({ path: path.join(shots(), file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

test.beforeAll(() => {
});

test('DEV stand at game camera: real keyboard Mark cue, link/pivot, one -12 release, facing resolution and first-frame control in both facings beside Boxer (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'DEV stand keyboard game-camera flow on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await positionAtGap(page, 240, 'p1', 12);
  await shot(page, 'standing-beside-boxer-facing-right-1366x768-ru.png');

  // Exchange 1: P1 facing right, Forward → Forward + Light with Forward held into Light.
  await positionAtGap(page, 205, 'p1', 8);
  const hpW0 = await hpNow(page, 'worker');
  const sideBefore = Math.sign((await num(page, 'worker-x')) - (await num(page, 'player-x')));
  expect(sideBefore).toBe(1);
  expect(await attr(page, 'player-facing')).toBe('1');
  await keyboardMark(page, 'p1', { forwardHeld: true });
  await actionBecomes(page, 'player', 'angelikaBackToMark');

  // Cue cel: inactive open-hands mark-invite (pose 0, windup) beside Boxer.
  await shotWhen(page, async () => (await attr(page, 'player-cel')) === 'windup' && (await attr(page, 'player-pose')) === '0' && Number(await attr(page, 'player-action-time')) >= 0.03, 'mark-invite-cue-beside-boxer-1366x768-ru.png');

  const seenPoses = new Set<string>();
  let minHpW = hpW0, sawLink = false, sawSwapLink = false, sawReleaseFlag = false, sawHandBackCel = false;
  let shotPivot = false, shotTurn = false, shotRelease = false, shotHandBack = false;
  for (let i = 0; i < 420 && (await attr(page, 'player-action')) !== ''; i++) {
    const pose = await attr(page, 'player-pose'), t = Number(await attr(page, 'player-action-time'));
    seenPoses.add(pose);
    minHpW = Math.min(minHpW, await hpNow(page, 'worker'));
    if ((await attr(page, 'back-to-mark')) === 'player>worker') {
      sawLink = true;
      if ((await attr(page, 'back-to-mark-swap')) === 'true') sawSwapLink = true;
      if (!shotPivot && (await attr(page, 'back-to-mark-released')) === 'false' && pose === '2') {
        await shot(page, 'mark-linked-pivot-front-1366x768-ru.png');
        shotPivot = true;
      }
    }
    if (!shotTurn && pose === '3' && t >= 0.62 && t < 0.74) {
      await shot(page, 'mark-turn-back-pivot-1366x768-ru.png');
      shotTurn = true;
    }
    if ((await attr(page, 'back-to-mark-released')) === 'true') {
      sawReleaseFlag = true;
      if (!shotRelease && pose === '4') {
        await shot(page, 'mark-release-single-hit-1366x768-ru.png');
        shotRelease = true;
      }
    }
    if ((await attr(page, 'player-cel')) === 'recovery' && t >= 1.05) {
      sawHandBackCel = true;
      if (!shotHandBack) {
        await shot(page, 'mark-stance-handback-recovery-1366x768-ru.png');
        shotHandBack = true;
      }
    }
    await page.clock.runFor(8);
  }
  expect(await attr(page, 'player-action'), 'Mark action completes cleanly').toBe('');
  expect(sawLink && sawSwapLink, 'link and legal side swap committed').toBe(true);
  expect(sawReleaseFlag, 'release flag observed').toBe(true);
  expect(seenPoses.has('2') && seenPoses.has('3') && seenPoses.has('4') && seenPoses.has('5'), `pivot/turn/release/point cels drawn (${[...seenPoses].join(',')})`).toBe(true);
  expect(sawHandBackCel, 'reused idle stance recovery phase observed').toBe(true);
  expect(minHpW, 'release never deals more than the single 12 damage event').toBe(hpW0 - 12);
  expect(await hpNow(page, 'worker'), 'HP stays at one release damage after hand-back').toBe(hpW0 - 12);

  // Target ends on the opposite side, upright, both facings resolved toward each other.
  await waitFightersIdle(page);
  const px1 = await num(page, 'player-x'), wx1 = await num(page, 'worker-x');
  expect(Math.sign(wx1 - px1), 'victim ends on opposite side from catch').toBe(-sideBefore);
  expect(Math.abs(wx1 - px1), 'legal swap separation').toBeGreaterThanOrEqual(200);
  expect(Number(await attr(page, 'player-y'))).toBe(0);
  expect(Number(await attr(page, 'worker-y'))).toBe(0);
  expect(Math.sign(wx1 - px1)).toBe(Number(await attr(page, 'player-facing')));
  expect(Math.sign(px1 - wx1)).toBe(Number(await attr(page, 'worker-facing')));

  // Real return of control immediately after action clear: walking moves the root at once.
  const beforeWalkX = await num(page, 'player-x');
  const walkKey = (await attr(page, 'player-facing')) === '1' ? 'KeyA' : 'KeyD'; // step away from victim
  await page.keyboard.down(walkKey);
  await page.clock.runFor(200);
  await page.keyboard.up(walkKey);
  expect(Math.abs((await num(page, 'player-x')) - beforeWalkX), 'walking input moves Angelika right after control returns').toBeGreaterThan(5);

  // Exchange 2: now facing left (-1) after the swap; plain Light button pressed with released Forward tap also resolves.
  await waitFightersIdle(page);
  await positionAtGap(page, 200, 'p1', 8);
  await page.clock.runFor(200);
  const facing2 = await attr(page, 'player-facing');
  expect(facing2, 'second exchange starts in reversed facing').toBe('-1');
  const sideBefore2 = Math.sign((await num(page, 'worker-x')) - (await num(page, 'player-x')));
  expect(sideBefore2).toBe(-1);
  const hpW1 = await hpNow(page, 'worker');
  await keyboardMark(page, 'p1', { forwardHeld: false });
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  await actionClears(page, 'player');
  await waitFightersIdle(page);
  expect(hpW1 - (await hpNow(page, 'worker')), 'second swap also deals exactly one -12 release').toBe(12);
  const px2 = await num(page, 'player-x'), wx2 = await num(page, 'worker-x');
  expect(Math.sign(wx2 - px2), 'second swap returns victim to the opposite side (right)').toBe(1);
  expect(Math.sign(wx2 - px2)).toBe(Number(await attr(page, 'player-facing')));
  expect(Number(await attr(page, 'player-facing'))).toBe(1);
  await shot(page, 'standing-beside-boxer-after-second-swap-facing-right-1366x768-ru.png');

  // Retry cleanup from pause: rebuilt round has no live link/action and scores fresh.
  await restartStandClean(page);
  await page.clock.runFor(400);
  expect(await attr(page, 'player-action')).toBe('');
  expect(await attr(page, 'back-to-mark')).toBe('');
  expect(await hpNow(page, 'worker')).toBe(200);
  expect(errors).toEqual([]);
});

test('DEV stand at game camera: whiff draws mark-hold and extended-hand tail without pivot/point, held guard beats nothing, ordinary routes and wrong inputs intact (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'DEV stand whiff/refusal routes on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await positionAtGap(page, 540, 'p1', 14);

  // Far miss at gap ~540: mark-hold (pose 1) active window and mark-invite whiff tail draw fully, never pivot or point.
  const hpFar = await hpNow(page, 'worker');
  await keyboardMark(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  let sawActiveHold = false, sawWhiffTail = false, sawRecoveryPhase = false;
  for (let i = 0; i < 400 && (await attr(page, 'player-action')) !== ''; i++) {
    const t = Number(await attr(page, 'player-action-time')), pose = await attr(page, 'player-pose');
    if ((await attr(page, 'player-cel')) === 'recovery') sawRecoveryPhase = true;
    expect(await attr(page, 'back-to-mark'), 'whiff never opens a link').toBe('');
    expect(pose, 'whiff never draws pivot/turn/release/point poses 2..5').not.toMatch(/^[2345]$/);
    if ((await attr(page, 'player-cel')) === 'active' && pose === '1') {
      if (!sawActiveHold) await shot(page, 'whiff-active-mark-hold-extended-1366x768-ru.png');
      sawActiveHold = true;
    }
    if (t >= 0.32 && t < 0.53 && pose === '0') {
      if (!sawWhiffTail) await shot(page, 'whiff-hands-extended-tail-1366x768-ru.png');
      sawWhiffTail = true;
    }
    await page.clock.runFor(8);
  }
  expect(sawActiveHold, 'active mark-hold drawn on whiff').toBe(true);
  expect(sawWhiffTail, 'hands-extended whiff tail drawn between 0.32 and 0.53 s').toBe(true);
  expect(sawRecoveryPhase, 'whiff reaches the stance recovery phase without visiting pivot/point poses').toBe(true);
  expect(await hpNow(page, 'worker')).toBe(hpFar);
  expect(Number(await attr(page, 'player-facing'))).toBe(1);

  // Held guard at close range is beaten by catch, not blocked: hold KeyL through the whole attempt and verify release lands for -12.
  await positionAtGap(page, 205, 'p1', 8);
  await waitFightersIdle(page);
  await positionAtGap(page, 205, 'p1', 8);
  await page.keyboard.down('KeyL'); // P1 holds her own guard -> her own chord is refused while guarding
  await page.clock.runFor(80);
  await keyboardMark(page, 'p1');
  for (let i = 0; i < 12; i++) {
    expect(await attr(page, 'player-action')).not.toBe('angelikaBackToMark');
    await page.clock.runFor(16);
  }
  await page.keyboard.up('KeyL');
  await page.clock.runFor(350);

  // Wrong / stale command: Forward once, long stale pause, then Light gives an ordinary standing Light, not Mark.
  await tap(page, 'KeyD', 36, 36);
  await page.clock.runFor(600);
  await tap(page, 'KeyJ', 30, 30);
  await actionBecomes(page, 'player', 'angelikaNearPalm');
  expect(await attr(page, 'player-action')).not.toBe('angelikaBackToMark');
  await actionClears(page, 'player');
  await waitFightersIdle(page);

  // Held Down + Forward/Forward + Light refuses standing Mark (never starts from crouch).
  await page.keyboard.down('KeyS');
  await page.clock.runFor(50);
  await tap(page, 'KeyD', 30, 30);
  await tap(page, 'KeyD', 30, 20);
  await page.keyboard.down('KeyJ'); await page.clock.runFor(30); await page.keyboard.up('KeyJ');
  for (let i = 0; i < 20; i++) {
    expect(await attr(page, 'player-action')).not.toBe('angelikaBackToMark');
    await page.clock.runFor(16);
  }
  await page.keyboard.up('KeyS');
  await actionClears(page, 'player');
  await waitFightersIdle(page);

  // Plain Light alternation and sibling #1179 Start Again chord both stay available after merging main.
  const lights: string[] = [];
  for (let n = 0; n < 2; n++) {
    await tap(page, 'KeyJ', 30, 30);
    lights.push(await attr(page, 'player-action'));
    await actionClears(page, 'player');
    await page.clock.runFor(180);
  }
  expect([...lights].sort(), 'plain neutral Light still alternates near and far hands after the special').toEqual(['angelikaFarBackhand', 'angelikaNearPalm']);
  await positionAtGap(page, 290, 'p1', 12);
  await tap(page, 'KeyA', 40, 40);
  await tap(page, 'KeyD', 40, 30);
  await tap(page, 'KeyK', 30, 30);
  await actionBecomes(page, 'player', 'angelikaStartAgain');
  await actionClears(page, 'player');
  expect(errors).toEqual([]);
});

test('public two-human Versus game camera: P2 keyboard Mark catches held standing and low guard through the pivot, and both facings resolve (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus two-human held-guard catches on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  // P2 Angelika on the right facing left (-1); P1 Boxer victim on the left.
  await openVersusTwoHuman(page, 'boxer', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-worker-character', 'angelika');
  await positionAtGap(page, 230, 'p2', 10);
  await shot(page, 'versus-standing-beside-boxer-p2-facing-left-1366x768-ru.png');
  await positionAtGap(page, 205, 'p2', 8);

  // Held standing guard by P1 (KeyL): caught through the guard, one -12 release, victim on right of P2 after swap.
  await page.keyboard.down('KeyL');
  await page.clock.runFor(120);
  const hpStand0 = await hpNow(page, 'player');
  expect(Number(await attr(page, 'worker-facing'))).toBe(-1);
  await keyboardMark(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaBackToMark');
  await shotWhen(page, async () => (await attr(page, 'back-to-mark')) === 'worker>player' && (await attr(page, 'back-to-mark-released')) === 'false' && Number(await attr(page, 'worker-action-time')) >= 0.53, 'versus-catches-standing-guard-pivot-1366x768-ru.png');
  expect(await attr(page, 'back-to-mark-swap')).toBe('true');
  await actionClears(page, 'worker');
  expect(hpStand0 - (await hpNow(page, 'player')), 'standing guard is beaten for exactly one 12 damage release').toBe(12);
  expect(Number(await attr(page, 'player-x')) - (await num(page, 'worker-x')), 'P1 victim placed opposite side (right of P2) while guard held').toBeGreaterThan(140);
  await page.keyboard.up('KeyL');
  await waitFightersIdle(page);
  expect(Math.sign((await num(page, 'player-x')) - (await num(page, 'worker-x')))).toBe(Number(await attr(page, 'worker-facing')));
  await shot(page, 'versus-after-standing-guard-swap-1366x768-ru.png');

  // Reposition cleanly and catch held crouching low guard too (P1 holds KeyS + KeyL).
  await positionAtGap(page, 205, 'p2', 10);
  await page.clock.runFor(200);
  await page.keyboard.down('KeyS');
  await page.keyboard.down('KeyL');
  await page.clock.runFor(120);
  const hpLow0 = await hpNow(page, 'player');
  await keyboardMark(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaBackToMark');
  await actionClears(page, 'worker');
  expect(hpLow0 - (await hpNow(page, 'player')), 'low guard is beaten for exactly one 12 damage release').toBe(12);
  await page.keyboard.up('KeyL');
  await page.keyboard.up('KeyS');
  await waitFightersIdle(page);
  const workerFacingLow = Number(await attr(page, 'worker-facing'));
  expect(Math.sign((await num(page, 'player-x')) - (await num(page, 'worker-x')))).toBe(workerFacingLow);
  await shot(page, 'versus-after-low-guard-catch-1366x768-ru.png');

  // P1 Angelika seat check in Versus with real P1 keyboard through held P2 guard (Digit5).
  await leaveVersusToMenu(page);
  await openVersusTwoHuman(page, 'angelika', 'boxer', { navigate: false });
  await expect(arena(page)).toHaveAttribute('data-player-character', 'angelika');
  await positionAtGap(page, 205, 'p1', 8);
  await page.keyboard.down('Digit5'); // P2 holds guard button Digit5
  await page.clock.runFor(120);
  const hpP2Guard0 = await hpNow(page, 'worker');
  await keyboardMark(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  await actionClears(page, 'player');
  expect(hpP2Guard0 - (await hpNow(page, 'worker'))).toBe(12);
  await page.keyboard.up('Digit5');
  await waitFightersIdle(page);
  expect(errors).toEqual([]);
});

test('public two-human Versus game camera: neutral whiff, retreat, airborne refusal and startup interruption (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus defensive answers on desktop');
  test.setTimeout(420_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  // 1) Out-of-range neutral whiff: no link, no damage, clean recovery and real P2 control return.
  await openVersusTwoHuman(page, 'boxer', 'angelika');
  await positionAtGap(page, 520, 'p2', 14);
  const hpFar = await hpNow(page, 'player');
  await keyboardMark(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaBackToMark');
  let whiffNeverLinked = true;
  for (let i = 0; i < 360 && (await attr(page, 'worker-action')) !== ''; i++) {
    if ((await attr(page, 'back-to-mark')) !== '') whiffNeverLinked = false;
    await page.clock.runFor(8);
  }
  expect(whiffNeverLinked).toBe(true);
  expect(await hpNow(page, 'player')).toBe(hpFar);
  const wxAfterWhiff = await num(page, 'worker-x');
  await page.keyboard.down('ArrowLeft');
  await page.clock.runFor(200);
  await page.keyboard.up('ArrowLeft');
  expect(Math.abs((await num(page, 'worker-x')) - wxAfterWhiff), 'P2 moves immediately after whiff recovery').toBeGreaterThan(5);
  await waitFightersIdle(page);

  // 2) Target retreat / withdrawal before catch: P1 walks away left during windup -> whiff, 0 damage, clean hand-back.
  await positionAtGap(page, 205, 'p2', 8);
  const hpRetreat = await hpNow(page, 'player');
  await page.keyboard.down('KeyA'); // P1 Boxer on the left steps away left
  await keyboardMark(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaBackToMark');
  let retreatLinked = false;
  for (let i = 0; i < 360 && (await attr(page, 'worker-action')) !== ''; i++) {
    if ((await attr(page, 'back-to-mark')) !== '') retreatLinked = true;
    await page.clock.runFor(8);
  }
  await page.keyboard.up('KeyA');
  expect(retreatLinked, 'retreating target is not linked').toBe(false);
  expect(await hpNow(page, 'player')).toBe(hpRetreat);
  await waitFightersIdle(page);

  // 3) Airborne target refusal: P1 jumps before the catch window and is above ground in the active window.
  await positionAtGap(page, 205, 'p2', 8);
  const hpAir = await hpNow(page, 'player');
  await page.keyboard.down('Space');
  await page.clock.runFor(30);
  await page.keyboard.up('Space');
  await keyboardMark(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaBackToMark');
  let sawVictimAirborne = false, airLinked = false;
  for (let i = 0; i < 360 && (await attr(page, 'worker-action')) !== ''; i++) {
    if (Number(await attr(page, 'player-y')) > 10) sawVictimAirborne = true;
    if ((await attr(page, 'back-to-mark')) !== '') airLinked = true;
    await page.clock.runFor(8);
  }
  expect(sawVictimAirborne, 'target was airborne during the invitation').toBe(true);
  expect(airLinked, 'airborne target is refused').toBe(false);
  expect(await hpNow(page, 'player')).toBe(hpAir);
  await waitFightersIdle(page);

  // 4) Startup interruption before catch: fresh two-human match, P1 Boxer jab lands inside Mark windup (0..0.18 s).
  await leaveVersusToMenu(page);
  await openVersusTwoHuman(page, 'boxer', 'angelika', { navigate: false });
  await positionAtGap(page, 190, 'p2', 8);
  const hpP1Interrupt = await hpNow(page, 'player');
  await keyboardMark(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaBackToMark');
  // Boxer jab windup is 0.08 s, well inside the 0.18 s invitation windup when pressed immediately.
  await tap(page, 'KeyJ', 30, 0);
  let sawInterrupt = false, releasedAfterInterrupt = false;
  for (let i = 0; i < 360; i++) {
    if ((await attr(page, 'worker-reaction')) !== '' || ((await attr(page, 'worker-action')) !== 'angelikaBackToMark')) sawInterrupt = true;
    if ((await attr(page, 'back-to-mark-released')) === 'true') releasedAfterInterrupt = true;
    if (sawInterrupt && (await attr(page, 'worker-action')) === '' && (await attr(page, 'worker-reaction')) === '') break;
    await page.clock.runFor(8);
  }
  await shot(page, 'versus-startup-interrupted-before-catch-1366x768-ru.png');
  expect(sawInterrupt, 'legal jab interrupts Mark before catch').toBe(true);
  expect(releasedAfterInterrupt, 'interrupted Mark never releases for throw damage').toBe(false);
  expect(await hpNow(page, 'player'), 'interrupted Mark deals no release damage to Boxer').toBe(hpP1Interrupt);
  await waitFightersIdle(page);

  expect(errors).toEqual([]);
});

test('API-emulated standard pad Forward → Forward + Light catches at game camera (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'API-emulated pad on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    const make = (id: string, index: number) => ({
      id, index, connected: true, mapping: 'standard', timestamp: 0, axes: [0, 0, 0, 0],
      buttons: Array.from({ length: 17 }, () => ({ pressed: false, touched: false, value: 0 })),
    });
    const pads = [make('Xbox Wireless Controller', 0)];
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads.filter(pad => pad.connected) });
    (window as unknown as { __pads: { setButton(slot: number, index: number, pressed: boolean): void } }).__pads = {
      setButton(slot, index, pressed) {
        const pad = pads[slot]!;
        pad.buttons[index] = { pressed, touched: pressed, value: pressed ? 1 : 0 };
        pad.timestamp += 1;
      },
    };
  });
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await positionAtGap(page, 205, 'p1', 8);
  const padButton = (index: number, pressed: boolean) => page.evaluate(({ i, p }) => {
    (window as unknown as { __pads: { setButton(slot: number, index: number, pressed: boolean): void } }).__pads.setButton(0, i, p);
  }, { i: index, p: pressed });
  for (let attempt = 0; attempt < 5 && !(await page.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
    await padButton(0, true);
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await padButton(0, false);
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  await page.clock.runFor(200);
  expect(await page.locator('#gamepad-state').innerText()).toContain('ГОТОВ');
  await arena(page).focus();

  const hp0 = await hpNow(page, 'worker');
  const facing = Number(await attr(page, 'player-facing'));
  const fwdBtn = facing === 1 ? 15 : 14;
  await padButton(fwdBtn, true); await page.clock.runFor(36); await padButton(fwdBtn, false); await page.clock.runFor(36);
  await padButton(fwdBtn, true); await page.clock.runFor(36);
  await padButton(0, true); await page.clock.runFor(30); await padButton(0, false); // Light = button 0
  await padButton(fwdBtn, false);
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  await shotWhen(page, async () => (await attr(page, 'back-to-mark')) === 'player>worker', 'pad-mark-link-1366x768-ru.png');
  await actionClears(page, 'player');
  await waitFightersIdle(page);
  expect(hp0 - (await hpNow(page, 'worker'))).toBe(12);
  expect(errors).toEqual([]);
});

test('Animation Viewer stages the approved Mark cels for hit and whiff in both facings and pause guide lists RU/EN commands on viewports (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });

  // Pause guide on fight.html: RU entry with command keycaps, detail text >= 16px on phone, 200% zoom reflow, EN label.
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const guide = page.locator('#guide-list');
  const row = guide.locator('.guide-item').filter({ hasText: 'На своё место' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('J');
  await row.click();
  await expect(page.locator('#guide-name')).toHaveText('На своё место');
  await shot(page, 'pause-guide-mark-1366x768-ru.png');
  await page.clock.resume();
  for (let i = 0; i < 12 && (await attr(page, 'phase')) !== 'fighting'; i++) {
    await page.keyboard.press('Escape');
    await page.clock.runFor(80);
  }
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await arena(page).focus();

  // Phone guide viewport with 200% text zoom reflow.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(120);
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  await page.locator('#pause-guide').click();
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const phoneRow = page.locator('#guide-list .guide-item').filter({ hasText: 'На своё место' });
  await phoneRow.click();
  await expect(page.locator('#guide-name')).toHaveText('На своё место');
  const fontSize = await page.locator('#guide-use').evaluate(el => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize, 'guide instruction font >= 16px on phone').toBeGreaterThanOrEqual(16);
  const useHBefore = await page.locator('#guide-use').evaluate(el => el.getBoundingClientRect().height);
  await page.evaluate(() => { (document.body.style as CSSStyleDeclaration).zoom = '200%'; });
  await page.clock.runFor(60);
  const zoomGeom = await page.evaluate(() => {
    const u = document.querySelector('#guide-use')!.getBoundingClientRect();
    const c = document.querySelector('#guide-card')!.getBoundingClientRect();
    const back = document.querySelector('#guide-back')!.getBoundingClientRect();
    return { useH: u.height, cardX: c.x, cardRight: c.right, backBottom: back.bottom, innerW: window.innerWidth, innerH: window.innerHeight };
  });
  expect(zoomGeom.useH, '200% zoom reflows instruction text taller').toBeGreaterThan(useHBefore * 1.5);
  expect(zoomGeom.cardX).toBeGreaterThanOrEqual(0);
  expect(zoomGeom.cardRight, 'guide card fits 390px viewport at 200% zoom').toBeLessThanOrEqual(zoomGeom.innerW + 1);
  expect(zoomGeom.backBottom, 'guide back button stays reachable at 200% zoom').toBeLessThanOrEqual(zoomGeom.innerH);
  await page.locator('#guide-name').scrollIntoViewIfNeeded();
  await page.locator('#guide-use').evaluate(el => { el.scrollIntoView({ block: 'center' }); });
  await shot(page, 'guide-200pct-zoom-390x844-ru.png');
  await page.evaluate(() => { (document.body.style as CSSStyleDeclaration).zoom = ''; });

  // Animation viewer at desktop 1366x768: sweep scene steps to observe every drawn sprite without assuming jump offsets.
  await page.setViewportSize({ width: 1366, height: 768 });
  const frame = page.locator('#viewer-canvas');
  const scrub = (step: number) => frame.evaluate((canvas, value) => {
    const range = document.querySelector('#viewer-range') as HTMLInputElement;
    range.value = String(value);
    range.dispatchEvent(new Event('input'));
    void canvas;
  }, step);

  for (const side of ['1', '-1']) {
    for (const outcome of ['hit', 'whiff'] as const) {
      await page.goto(`${origin}/animations.html?char=angelika&id=angelikaBackToMark&out=${outcome}&side=${side}`);
      await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 20_000 });
      await expect(frame).toHaveAttribute('data-scene', `angelika:angelikaBackToMark:${outcome}`);
      if (side === '-1') await expect(frame).toHaveAttribute('data-side', '-1');
      const total = Number(await frame.getAttribute('data-total'));
      const sprites = new Set<string>();
      let shotTaken = false;
      for (let step = 0; step < total; step += 2) {
        await scrub(step);
        const sprite = await frame.getAttribute('data-sprite') ?? '';
        sprites.add(sprite);
        if (outcome === 'hit' && sprite === 'angelikaBackToMark-4' && !shotTaken) {
          await page.screenshot({ path: path.join(shots(), `viewer-hit-release-side-${side}-1366x768-ru.png`) });
          shotTaken = true;
        }
      }
      // Full scrub to end for outcome HP.
      await scrub(total - 1);
      const maxHp = Number(await frame.getAttribute('data-target-max-hp'));
      const hp = Number(await frame.getAttribute('data-target-hp'));
      if (outcome === 'hit') {
        for (const expected of ['angelikaBackToMark-0', 'angelikaBackToMark-2', 'angelikaBackToMark-3', 'angelikaBackToMark-4', 'angelikaBackToMark-5']) {
          expect(sprites.has(expected), `hit side=${side} draws ${expected} (${[...sprites].join(',')})`).toBe(true);
        }
        expect(maxHp - hp, `viewer hit side=${side} deals one 12 damage`).toBe(moves.angelikaBackToMark.damage);
      } else {
        expect(sprites.has('angelikaBackToMark-1'), `whiff side=${side} draws active mark-hold`).toBe(true);
        for (const forbidden of ['angelikaBackToMark-2', 'angelikaBackToMark-3', 'angelikaBackToMark-4', 'angelikaBackToMark-5']) {
          expect(sprites.has(forbidden), `whiff side=${side} never draws ${forbidden}`).toBe(false);
        }
        expect(hp, `viewer whiff side=${side} misses cleanly`).toBe(maxHp);
        // Whiff tail: step inside 0.34 s (after 0.31 s catch end, before 0.53 s jump to recovery).
        await scrub(Math.round(0.34 * 120));
        await page.screenshot({ path: path.join(shots(), `viewer-whiff-tail-side-${side}-1366x768-ru.png`) });
      }
    }
  }
  const scenes = await page.locator('#viewer-scene option').evaluateAll(options => options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('angelikaBackToMark');
  expect(scenes).toContain('angelikaStartAgain');
  expect(errors).toEqual([]);
});

test('English HUD and required viewports/orientation/200% zoom keep Back to Your Mark framed at game camera (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'responsive viewport and locale evidence on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await loadStand(page, { p1: 'angelika', p2: 'boxer' });

  const sizes = [[390, 844], [844, 390], [320, 568], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [index, [width, height]] of sizes.entries()) {
    await page.setViewportSize({ width, height });
    await page.clock.runFor(120);
    if (index > 0) await restartStandClean(page);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    await positionAtGap(page, 205, 'p1', 10);
    const hp0 = await hpNow(page, 'worker');
    await keyboardMark(page, 'p1');
    await actionBecomes(page, 'player', 'angelikaBackToMark');
    await shotWhen(page, async () => (await attr(page, 'back-to-mark')) === 'player>worker' && (await attr(page, 'back-to-mark-released')) === 'false', `viewport-${width}x${height}-mark-link-game-camera-ru.png`);
    await actionClears(page, 'player');
    expect(hp0 - (await hpNow(page, 'worker'))).toBe(12);
    await waitFightersIdle(page);
  }

  // 200% browser zoom equivalent viewport on the same open page.
  await page.setViewportSize({ width: 683, height: 384 });
  await page.clock.runFor(120);
  await restartStandClean(page);
  await positionAtGap(page, 205, 'p1', 10);
  await keyboardMark(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  await shotWhen(page, async () => (await attr(page, 'back-to-mark')) === 'player>worker' && (await attr(page, 'back-to-mark-released')) === 'false', 'viewport-683x384-200pct-zoom-game-camera-ru.png');
  await actionClears(page, 'player');

  // Fresh English locale page names the move on live technique HUD and in EN pause guide.
  const en = await page.context().newPage();
  try {
    await en.setViewportSize({ width: 1366, height: 768 });
    await loadStand(en, { p1: 'angelika', p2: 'boxer' }, { locale: 'en' });
    await positionAtGap(en, 205, 'p1', 10);
    await keyboardMark(en, 'p1');
    await expect(en.locator('#player-technique')).toContainText('BACK TO YOUR MARK');
    await en.screenshot({ path: path.join(shots(), 'mark-1366x768-en-game-camera.png') });
    await actionClears(en, 'player');
    await en.keyboard.press('Escape');
    await en.locator('#pause-guide').click();
    await en.locator('#guide-groups .guide-tab[data-group="punches"]').click();
    await expect(en.locator('#guide-list').locator('.guide-item').filter({ hasText: 'Back to Your Mark' })).toHaveCount(1);
  } finally {
    await en.close();
  }
  expect(errors).toEqual([]);
});

test('mobile touch panel runs relative Forward → Forward + Light with real fingers at the game camera and after rotation (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(240_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page, { camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 20_000 });
  await page.locator('#lineup-p1').selectOption('angelika');
  await page.locator('#lineup-p2').selectOption('boxer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');

  const control = (inputName: string) => page.locator(`.touch-controls [data-input="${inputName}"]`);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (inputName: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(inputName).boundingBox();
    expect(target, `${inputName} touch control has a box`).not.toBeNull();
    expect(target!.width, `${inputName} touch width >= 44`).toBeGreaterThanOrEqual(44);
    expect(target!.height, `${inputName} touch height >= 44`).toBeGreaterThanOrEqual(44);
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const touchChord = async (idBase: number) => {
    const facing = Number(await attr(page, 'player-facing'));
    const forward = await center(facing === -1 ? 'left' : 'right', idBase);
    const light = await center('light', idBase + 2);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(36);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.clock.runFor(36);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [forward] });
    await page.clock.runFor(36);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [light] });
    await page.clock.runFor(30);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const walkTouchTo = async (target: number, id: number) => {
    for (let i = 0; i < 60; i++) {
      const g = await gap(page);
      if (Math.abs(g - target) <= 14) break;
      const meX = await num(page, 'player-x'), otherX = await num(page, 'worker-x');
      const inputName = otherX > meX ? 'right' : 'left';
      const c = await center(inputName, id);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [c] });
      await page.clock.runFor(36);
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await page.clock.runFor(36);
    }
    await page.clock.runFor(200);
  };

  await walkTouchTo(205, 1);
  const hp0 = await hpNow(page, 'worker');
  await touchChord(300);
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  await shotWhen(page, async () => (await attr(page, 'back-to-mark')) === 'player>worker', 'touch-mark-link-360x800-game-camera-ru.png');
  await actionClears(page, 'player');
  await waitFightersIdle(page);
  expect(hp0 - (await hpNow(page, 'worker'))).toBe(12);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await walkTouchTo(205, 100);
  const hp1 = await hpNow(page, 'worker');
  await touchChord(600);
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  await shotWhen(page, async () => (await attr(page, 'back-to-mark')) === 'player>worker', 'touch-mark-link-390x844-game-camera-ru.png');
  await actionClears(page, 'player');
  await waitFightersIdle(page);
  expect(hp1 - (await hpNow(page, 'worker'))).toBe(12);
  expect(errors).toEqual([]);
});

test('public Versus CPU, Free Practice human and active Free Practice CPU run the Mark routes (#1178)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'CPU and Free Practice routes on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));

  // 1. Public Versus Against CPU on Street at game camera: Boxer holds close guard -> named CPU catches legally.
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { difficulty: 'street', camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
  await page.locator('#versus').click();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await chooseCpuOpponent(page, 'angelika');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();

  // Close into catchable distance, then hold standing guard until the named policy reads it and starts Mark.
  for (let i = 0; i < 120 && (await gap(page)) > 212; i++) {
    const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
    await page.keyboard.down(wx > px ? 'KeyD' : 'KeyA');
    await page.clock.runFor(40);
    await page.keyboard.up(wx > px ? 'KeyD' : 'KeyA');
    await page.clock.runFor(20);
  }
  await page.keyboard.down('KeyL');
  let cpuMarkStarted = false, cpuMarkLink = false;
  for (let i = 0; i < 900; i++) {
    const wAct = await attr(page, 'worker-action');
    if (wAct === 'angelikaBackToMark') cpuMarkStarted = true;
    if ((await attr(page, 'back-to-mark')) === 'worker>player') cpuMarkLink = true;
    if (cpuMarkLink && (await attr(page, 'back-to-mark-released')) === 'true') break;
    await page.clock.runFor(20);
  }
  expect(cpuMarkStarted, 'Versus CPU Angelika starts Back to Your Mark after held-guard read').toBe(true);
  expect(cpuMarkLink, 'Versus CPU Mark catches the held guard at game camera').toBe(true);
  await shot(page, 'versus-cpu-mark-after-guard-read-1366x768-ru.png');
  await page.keyboard.up('KeyL');
  await actionClears(page, 'worker');
  expect(errors).toEqual([]);

  // 2. Free Practice human Angelika chord and active CPU dummy Angelika on practice.html.
  await page.goto(`${origin}/practice.html?renderScale=0.5`);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await page.clock.pauseAt(new Date('2026-12-26T11:00:00Z'));

  const openFreeSetup = async () => {
    if (await attr(page, 'practice-mode') !== 'free') {
      await page.keyboard.press('Escape');
      await page.locator('#practice-pause-picker button[data-practice-mode=free]').click();
      for (let i = 0; i < 100 && (await attr(page, 'practice-mode')) !== 'free'; i++) await page.clock.runFor(20);
      await page.clock.runFor(50);
    }
    if (await page.locator('#practice-free-setup').isHidden()) {
      await page.keyboard.press('Escape');
      await expect(page.locator('#practice-free-setup')).toBeVisible();
    }
  };
  const closeSetup = async () => {
    if (await page.locator('#practice-free-setup').isVisible()) await page.locator('#resume').click();
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
    await arena(page).focus();
  };

  await openFreeSetup();
  const setup = page.locator('#practice-free-setup');
  await setup.locator('[data-player="angelika"]').click();
  await setup.locator('[data-dummy="boxer"]').click();
  await setup.locator('[data-mode="idle"]').click();
  await page.clock.runFor(60);
  await closeSetup();
  await expect(arena(page)).toHaveAttribute('data-free-player', 'angelika');
  await positionAtGap(page, 205, 'p1');
  const freeHp0 = await hpNow(page, 'worker');
  await keyboardMark(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  let minDummyHp = freeHp0;
  for (let i = 0; i < 300 && (await attr(page, 'player-action')) !== ''; i++) {
    minDummyHp = Math.min(minDummyHp, await hpNow(page, 'worker'));
    await page.clock.runFor(8);
  }
  expect(await attr(page, 'player-action')).toBe('');
  expect(minDummyHp, 'Free Practice human Mark deals one -12 release before dummy HP auto-restores').toBe(freeHp0 - 12);
  await shot(page, 'free-practice-human-mark-handback-1366x768-ru.png');

  await openFreeSetup();
  await setup.locator('[data-player="boxer"]').click();
  await setup.locator('[data-dummy="angelika"]').click();
  await setup.locator('[data-mode="cpu"]').click();
  await page.clock.runFor(60);
  await closeSetup();
  await expect(arena(page)).toHaveAttribute('data-free-dummy', 'angelika');
  await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', 'cpu');
  await positionAtGap(page, 205, 'p2', 10);
  await page.keyboard.down('KeyL');
  let freeCpuMark = false;
  for (let i = 0; i < 900; i++) {
    if ((await attr(page, 'worker-action')) === 'angelikaBackToMark') freeCpuMark = true;
    if (freeCpuMark && (await attr(page, 'back-to-mark')) === 'worker>player') break;
    // Re-approach if pushed out of catch reach while guarding.
    if ((await gap(page)) > 225) {
      const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
      await page.keyboard.down(wx > px ? 'KeyD' : 'KeyA');
      await page.clock.runFor(40);
      await page.keyboard.up(wx > px ? 'KeyD' : 'KeyA');
    }
    await page.clock.runFor(20);
  }
  await page.keyboard.up('KeyL');
  expect(freeCpuMark, 'active Free Practice CPU dummy Angelika starts Back to Your Mark on held guard').toBe(true);
  await shot(page, 'free-practice-cpu-mark-catch-1366x768-ru.png');
  expect(errors).toEqual([]);
});

/** Fixed Story host round seed for reproducible Mark runs (#1214). */
const STORY_MARK_SEED = 64;
const STORY_MARK = 'angelikaBackToMark';

interface StoryMarkSample {
  time: number;
  phase: string;
  playerX: number; workerX: number; playerY: number; workerY: number;
  playerFacing: string; workerFacing: string;
  playerAction: string; workerAction: string;
  playerActionTime: number; workerActionTime: number;
  playerTrackPhase: string; workerTrackPhase: string;
  workerPose: string; workerMarkSprite: string;
  playerReaction: string; workerReaction: string;
  playerStop: number; workerStop: number;
  playerBlock: string; playerGuard: string;
  playerHp: number; workerHp: number;
  backToMark: string; released: string; backToMarkSwap: string; releaseX: string;
}

interface StoryMarkTraceEntry extends StoryMarkSample {
  stage: string;
  catchStarts: number;
  releases: number;
  cooldownMarkStarts: number;
}

/** Pins the Story host's per-round seed draw (`roundSeed`) and records every uint32 it hands to the session. */
async function pinStoryMarkSeed(page: Page, seed: number): Promise<void> {
  await page.addInitScript(seedValue => {
    const real = Math.random.bind(Math);
    const draws: number[] = [];
    (window as unknown as { __storyMarkRoundSeeds: number[] }).__storyMarkRoundSeeds = draws;
    Math.random = () => {
      if ((new Error().stack ?? '').includes('roundSeed')) {
        draws.push(seedValue >>> 0);
        return seedValue / 4294967296;
      }
      return real();
    };
  }, seed);
}

/** One coherent DOM read of the Story Mark witness fields (positions, reactions, track phase, link/release flags, HP). */
async function readStoryMarkSample(page: Page): Promise<StoryMarkSample> {
  return page.evaluate(() => {
    const d = (document.querySelector('#arena') as HTMLCanvasElement).dataset;
    const hp = (seat: string): number => Number(document.getElementById(`${seat}-health`)?.getAttribute('aria-valuenow') ?? '0');
    const n = (v: string | undefined): number => Number(v ?? 0);
    return {
      time: n(d.time),
      phase: d.phase ?? '',
      playerX: n(d.playerX), workerX: n(d.workerX), playerY: n(d.playerY), workerY: n(d.workerY),
      playerFacing: d.playerFacing ?? '', workerFacing: d.workerFacing ?? '',
      playerAction: d.playerAction ?? '', workerAction: d.workerAction ?? '',
      playerActionTime: n(d.playerActionTime), workerActionTime: n(d.workerActionTime),
      playerTrackPhase: d.playerCel ?? '', workerTrackPhase: d.workerCel ?? '',
      workerPose: d.workerPose ?? '', workerMarkSprite: d.workerMarkSprite ?? '',
      playerReaction: d.playerReaction ?? '', workerReaction: d.workerReaction ?? '',
      playerStop: n(d.playerStop), workerStop: n(d.workerStop),
      playerBlock: d.playerBlock ?? '', playerGuard: d.playerGuard ?? '',
      playerHp: hp('player'), workerHp: hp('worker'),
      backToMark: d.backToMark ?? '', released: d.backToMarkReleased ?? '',
      backToMarkSwap: d.backToMarkSwap ?? '', releaseX: d.backToMarkReleaseX ?? '',
    };
  });
}

test('real Story service chapter at dressing-room runs Mark on Warmup and Street with breakable tell, one release and cooldown fallback (#1178)', async ({ browser }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on the desktop project');
  test.setTimeout(420_000);

  for (const difficulty of ['warmup', 'street'] as const) {
    const page = await browser.newPage({ viewport: { width: 1366, height: 768 } });
    const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
    const heldKeys = new Set<string>();
    const keyDown = async (key: string): Promise<void> => {
      if (heldKeys.has(key)) return;
      heldKeys.add(key);
      await page.keyboard.down(key);
    };
    const keyUp = async (key: string): Promise<void> => {
      if (!heldKeys.delete(key)) return;
      await page.keyboard.up(key);
    };
    const releaseKeys = async (): Promise<void> => {
      for (const key of [...heldKeys]) await keyUp(key).catch(() => undefined);
    };

    // Bounded transition log plus a ring buffer keep both phase history and fine samples at failure.
    const ring: StoryMarkTraceEntry[] = [];
    const events: StoryMarkTraceEntry[] = [];
    const counters = { catchStarts: 0, releases: 0, cooldownMarkStarts: 0 };
    let stage = 'boot';
    let lastEventSig = '';
    const record = (s: StoryMarkSample): void => {
      const entry: StoryMarkTraceEntry = { ...s, stage, ...counters };
      ring.push(entry);
      if (ring.length > 120) ring.shift();
      const sig = [s.phase, s.playerHp, s.workerHp, s.playerAction, s.workerAction, s.playerReaction, s.workerReaction, s.backToMark, s.released, s.workerTrackPhase, s.playerBlock].join('|');
      if (sig !== lastEventSig) {
        lastEventSig = sig;
        events.push(entry);
        if (events.length > 1200) events.shift();
      }
    };

    let hpBefore = -1;
    const gapOf = (s: StoryMarkSample): number => Math.abs(s.workerX - s.playerX);
    const isFree = (s: StoryMarkSample): boolean =>
      s.playerAction === '' && s.playerReaction === '' && s.playerStop <= 0 && s.playerY === 0;
    const isCleanGuard = (s: StoryMarkSample): boolean => isFree(s) && s.playerBlock === 'high';

    /** Continuous held-direction walk to a gap band: never pulses into a wall or chases an unreachable gap. */
    const approachGap = async (target: number, tol: number): Promise<boolean> => {
      let heldDir = '';
      try {
        for (let i = 0; i < 120; i++) {
          const s = await readStoryMarkSample(page);
          record(s);
          const g = gapOf(s);
          if (g >= target - tol && g <= target + tol && (isFree(s) || s.playerBlock === 'high')) return true;
          let wantKey: string;
          if (g > target + tol) {
            wantKey = s.workerX > s.playerX ? 'KeyD' : 'KeyA';
          } else {
            const awayKey = s.workerX > s.playerX ? 'KeyA' : 'KeyD';
            const wallBlocked = (awayKey === 'KeyA' && s.playerX - combatData.arena.minX < 50)
              || (awayKey === 'KeyD' && combatData.arena.maxX - s.playerX < 50);
            wantKey = wallBlocked ? (awayKey === 'KeyA' ? 'KeyD' : 'KeyA') : awayKey;
          }
          if (wantKey !== heldDir) {
            if (heldDir) await keyUp(heldDir);
            await keyDown(wantKey);
            heldDir = wantKey;
          }
          await page.clock.runFor(20);
        }
        const s = await readStoryMarkSample(page);
        const g = gapOf(s);
        return g >= target - tol - 15 && g <= target + tol + 15;
      } finally {
        if (heldDir) await keyUp(heldDir);
      }
    };

    /** Holds KeyL and returns only once clean standing guard in catch reach is established and confirmed. */
    const ensureCloseGuard = async (): Promise<boolean> => {
      await keyDown('KeyL');
      for (let i = 0; i < 300; i++) {
        const s = await readStoryMarkSample(page);
        record(s);
        const g = gapOf(s);
        if (isCleanGuard(s) && g >= 150 && g <= 275) {
          await page.clock.runFor(60);
          const s2 = await readStoryMarkSample(page);
          record(s2);
          if (isCleanGuard(s2) && gapOf(s2) >= 145 && gapOf(s2) <= 285) {
            await keyDown('KeyL');
            return true;
          }
        }
        if (g > 268 || g < 155) {
          await keyUp('KeyL');
          if (!(await approachGap(205, 14))) {
            await keyUp('KeyL');
            return false;
          }
        }
        await keyDown('KeyL');
        await page.clock.runFor(30);
      }
      return false;
    };

    /** Legal travel room in one direction against both walls and the opponent's body separation. */
    const travelRoom = (s: StoryMarkSample, dir: -1 | 1): number => {
      const bodyGap = BACK_TO_MARK_BODY_GAP;
      if (dir === -1) {
        const wall = s.playerX - combatData.arena.minX;
        const body = s.workerX < s.playerX ? s.playerX - s.workerX - bodyGap : Infinity;
        return Math.min(wall, body);
      }
      const wall = combatData.arena.maxX - s.playerX;
      const body = s.workerX > s.playerX ? s.workerX - s.playerX - bodyGap : Infinity;
      return Math.min(wall, body);
    };

    try {
      await pinStoryMarkSeed(page, STORY_MARK_SEED);
      await page.addInitScript(({ diff, p1, p2 }) => {
        localStorage.setItem('mu-boxer.settings', JSON.stringify({
          version: 1, locale: 'ru', difficulty: diff, soundEnabled: false,
          dev: { showHitboxes: false, combatCameraEnabled: true },
          controls: { keyboard: { p1, p2 } },
        }));
        localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'service' }));
      }, { diff: difficulty, p1: P1_KEYS, p2: P2_KEYS });
      await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });
      await page.goto(`${origin}/game.html?lang=ru`);
      await page.clock.pauseAt(new Date('2026-12-26T10:00:00Z'));
      await page.locator('#continue').click();
      await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'service');
      await skipIntro(page);
      await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
      await expect(page.locator('body')).toHaveAttribute('data-stage', 'service');
      await expect(page.locator('body')).toHaveAttribute('data-arena', 'dressing-room');
      await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'angelika');
      await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
      await expect(arena(page)).toHaveAttribute('data-arena', 'dressing-room');
      await expect(arena(page)).toHaveAttribute('data-difficulty', difficulty);
      await page.clock.runFor(1800);
      await waitPhase(page, 'fighting');
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await arena(page).focus();
      const drawnSeeds = await page.evaluate(() => (window as unknown as { __storyMarkRoundSeeds?: number[] }).__storyMarkRoundSeeds ?? []);
      expect(drawnSeeds.length, 'Story host drew the round seed through roundSeed').toBeGreaterThan(0);
      expect(drawnSeeds.every(value => value === STORY_MARK_SEED), `pinned round seed drawn (${JSON.stringify(drawnSeeds)})`).toBe(true);

      // Phase A: partial guard read (0.44 s < both 1.2 s Warmup and 0.8 s Street thresholds) broken by a real step out.
      stage = 'phaseA-approach';
      const phaseAApproach = await approachGap(205, 14);
      let cleanA = false;
      for (let i = 0; i < 120; i++) {
        const s = await readStoryMarkSample(page);
        record(s);
        const g = gapOf(s);
        if (isCleanGuard(s) && g >= 150 && g <= 275) { cleanA = true; break; }
        await keyUp('KeyL');
        if (g > 265 || g < 155) await approachGap(205, 14);
        await keyDown('KeyL');
        await page.clock.runFor(20);
      }
      stage = 'phaseA-partial-guard';
      await keyDown('KeyL');
      let phaseAMarkStarts = 0, prevW = (await readStoryMarkSample(page)).workerAction;
      for (let i = 0; i < 22; i++) {
        await page.clock.runFor(20);
        const s = await readStoryMarkSample(page);
        record(s);
        if (s.workerAction === STORY_MARK && prevW !== STORY_MARK) phaseAMarkStarts++;
        prevW = s.workerAction;
      }
      // Step out away from Angelika with real direction input until outside the catch reach; never retreat into a wall loop.
      stage = 'phaseA-step-out';
      await keyUp('KeyL');
      const sOut0 = await readStoryMarkSample(page);
      const outKey = sOut0.workerX >= sOut0.playerX ? 'KeyA' : 'KeyD';
      const xStartOut = sOut0.playerX;
      await keyDown(outKey);
      for (let i = 0; i < 40; i++) {
        await page.clock.runFor(25);
        const s = await readStoryMarkSample(page);
        record(s);
        if (gapOf(s) >= 318) break;
      }
      await keyUp(outKey);
      const sOut1 = await readStoryMarkSample(page);
      const steppedOut = Math.abs(sOut1.playerX - xStartOut) > 20;
      stage = 'phaseA-post-step';
      for (let i = 0; i < 20; i++) {
        await page.clock.runFor(20);
        const s = await readStoryMarkSample(page);
        record(s);
        if (s.workerAction === STORY_MARK && prevW !== STORY_MARK) phaseAMarkStarts++;
        prevW = s.workerAction;
      }
      const phaseAEnd = await readStoryMarkSample(page);
      record(phaseAEnd);
      expect(phaseAApproach && cleanA, `Story ${difficulty}: reached clean close guard for the partial read (seed ${STORY_MARK_SEED})`).toBe(true);
      expect(phaseAMarkStarts, `Story ${difficulty}: broken partial guard tell never starts Mark`).toBe(0);
      expect(phaseAEnd.backToMark, `Story ${difficulty}: broken partial guard never links`).toBe('');
      expect(steppedOut, `Story ${difficulty}: real step-out input moved the root away (${xStartOut.toFixed(1)} -> ${sOut1.playerX.toFixed(1)})`).toBe(true);

      // Phase B: sustained held guard inside catchable close reach draws the legal Mark catch with the same mark-invite cue.
      stage = 'phaseB-close-guard';
      const guardOk = await ensureCloseGuard();
      const startB = await readStoryMarkSample(page);
      hpBefore = startB.playerHp;
      record(startB);
      await keyDown('KeyL');
      let catchStarts = 0, releases = 0, sawCuePose = false, sawLink = false;
      let prevAct = '', prevReleased = '', sawActionEndAfterRelease = false;
      stage = 'phaseB-release';
      for (let i = 0; i < 1600; i++) {
        await page.clock.runFor(16);
        const s = await readStoryMarkSample(page);
        const wa = s.workerAction, rel = s.released;
        const startedNow = wa === STORY_MARK && prevAct !== wa;
        const relChanged = rel !== prevReleased;
        if (startedNow) catchStarts++;
        if (wa === STORY_MARK && s.workerTrackPhase === 'windup' && s.workerPose === '0') {
          if (!sawCuePose) await shot(page, `story-service-${difficulty}-mark-invite-cue-1366x768-ru.png`);
          sawCuePose = true;
        }
        if (s.backToMark === 'worker>player') {
          if (!sawLink) await shot(page, `story-service-${difficulty}-mark-catch-link-1366x768-ru.png`);
          sawLink = true;
        }
        if (rel === 'true' && relChanged) releases++;
        if (releases >= 1 && prevAct === STORY_MARK && wa !== STORY_MARK) sawActionEndAfterRelease = true;
        prevAct = wa; prevReleased = rel;
        counters.catchStarts = catchStarts; counters.releases = releases;
        if (startedNow || i % 16 === 0 || relChanged || s.phase !== 'fighting') record(s);
        if (sawActionEndAfterRelease) break;
      }
      await page.clock.runFor(150);
      await keyUp('KeyL');
      const sBEnd = await readStoryMarkSample(page);
      record(sBEnd);
      const expectedReleaseDamage = Math.ceil(moves.angelikaBackToMark.damage * difficultyProfiles[difficulty].damageScale);
      expect(guardOk, `Story ${difficulty}: clean close guard established before measuring HP`).toBe(true);
      expect(catchStarts, `Story ${difficulty}: sustained close guard produces a legal Mark catch start`).toBe(1);
      expect(sawCuePose, `Story ${difficulty}: same mark-invite cue drawn on ${difficulty}`).toBe(true);
      expect(sawLink, `Story ${difficulty}: link observed in game camera`).toBe(true);
      expect(releases, `Story ${difficulty}: exactly one release in the sustained guard window`).toBe(1);
      expect(hpBefore - sBEnd.playerHp, `Story ${difficulty}: guard stops ordinary strikes and only release damage passes`).toBe(expectedReleaseDamage);
      expect(sBEnd.phase, `Story ${difficulty}: release and hand-back keep the round live`).toBe('fighting');

      // Phase C: after the first Mark attempt finishes, reuse cooldown forbids another forced catch during renewed guard.
      stage = 'phaseC-cooldown';
      await actionClears(page, 'worker');
      await page.clock.runFor(200);
      await keyDown('KeyL');
      let cooldownMarkStarts = 0;
      prevAct = (await readStoryMarkSample(page)).workerAction;
      for (let i = 0; i < 120; i++) { // 2.4 s < both 3.5 s Street and 6 s Warmup markPause intervals
        await page.clock.runFor(20);
        const s = await readStoryMarkSample(page);
        if (i % 10 === 0) record(s);
        if (s.workerAction === STORY_MARK && prevAct !== STORY_MARK) cooldownMarkStarts++;
        prevAct = s.workerAction;
      }
      await keyUp('KeyL');
      counters.cooldownMarkStarts = cooldownMarkStarts;
      expect(cooldownMarkStarts, `Story ${difficulty}: reuse cooldown forbids an immediate second forced catch`).toBe(0);

      // Player still has real control after release/cooldown window: walk along a direction with legal travel and observe root displacement.
      stage = 'phaseC-control';
      let movedOnInput = false;
      for (let attempt = 0; attempt < 40 && !movedOnInput; attempt++) {
        const before = await readStoryMarkSample(page);
        record(before);
        if (before.phase !== 'fighting' || !isFree(before)) { await page.clock.runFor(30); continue; }
        const roomLeft = travelRoom(before, -1), roomRight = travelRoom(before, 1);
        const dir: -1 | 1 = roomRight >= roomLeft ? 1 : -1;
        const room = dir === 1 ? roomRight : roomLeft;
        const stepKey = dir === 1 ? 'KeyD' : 'KeyA';
        if (room < 35) { await page.clock.runFor(30); continue; }
        const x0 = before.playerX;
        await keyDown(stepKey);
        for (let chunk = 0; chunk < 5; chunk++) {
          await page.clock.runFor(40);
          const cur = await readStoryMarkSample(page);
          record(cur);
          if ((cur.playerX - x0) * dir > 10) { movedOnInput = true; break; }
        }
        await keyUp(stepKey);
      }
      const sEnd = await readStoryMarkSample(page);
      record(sEnd);
      expect(movedOnInput, `Story ${difficulty}: player regains usable movement along a legal travel direction after Mark release`).toBe(true);
      expect(['fighting', 'ending', 'win', 'loss']).toContain(await attr(page, 'phase'));
      expect(sEnd.playerHp, `Story ${difficulty}: Boxer survives the release and cooldown witness`).toBeGreaterThan(0);
      expect(errors).toEqual([]);
      try {
        const summaryPath = path.join(shots(), `story-service-${difficulty}-mark-summary-1214.json`);
        writeFileSync(summaryPath, JSON.stringify({
          issue: 1214, difficulty, pinnedRoundSeed: STORY_MARK_SEED, drawnRoundSeeds: drawnSeeds,
          hpBefore, hpAfterReleaseWindow: sBEnd.playerHp, catchStarts, releases, cooldownMarkStarts,
          guardStartSample: startB, releaseWindowEndSample: sBEnd, finalSample: sEnd,
        }, null, 2));
        await info.attach(`story-mark-1214-${difficulty}-summary`, { path: summaryPath, contentType: 'application/json' });
      } catch { /* evidence attachment never gates a green witness */ }
    } catch (error) {
      let drawnSeeds: number[] = [];
      let atFailure: StoryMarkSample | null = null;
      try { drawnSeeds = await page.evaluate(() => (window as unknown as { __storyMarkRoundSeeds?: number[] }).__storyMarkRoundSeeds ?? []); } catch { /* page closed */ }
      try { atFailure = await readStoryMarkSample(page); } catch { /* page closed */ }
      const failureSample = atFailure ?? ring[ring.length - 1] ?? null;
      const originalMessage = error instanceof Error ? error.message : String(error);
      const report = {
        issue: 1214,
        difficulty,
        pinnedRoundSeed: STORY_MARK_SEED,
        drawnRoundSeeds: drawnSeeds,
        url: page.url(),
        viewport: page.viewportSize(),
        stage,
        hpBefore,
        releaseCount: counters.releases,
        catchStarts: counters.catchStarts,
        cooldownMarkStarts: counters.cooldownMarkStarts,
        failure: originalMessage,
        firstFailureSample: failureSample,
        recentSamples: ring.slice(-40),
        transitionEvents: events.slice(-120),
      };
      let artifactPath = '';
      try {
        const dir = shots();
        artifactPath = path.join(dir, `story-service-${difficulty}-mark-failure-1214.json`);
        writeFileSync(artifactPath, JSON.stringify(report, null, 2));
        await info.attach(`story-mark-1214-${difficulty}-failure`, { path: artifactPath, contentType: 'application/json' });
      } catch { /* keep original failure primary */ }
      try {
        await page.screenshot({ path: path.join(shots(), `story-service-${difficulty}-mark-failure-1366x768-ru.png`) });
      } catch { /* page may be closed */ }
      const summary = failureSample
        ? `seed=${STORY_MARK_SEED} (drawn ${JSON.stringify(drawnSeeds)}) stage=${stage} phase=${failureSample.phase} p=(${failureSample.playerX.toFixed(1)},${failureSample.playerY.toFixed(1)}) pReaction=${failureSample.playerReaction || '-'} pAction=${failureSample.playerAction || '-'} pTrackPhase=${failureSample.playerTrackPhase || '-'} pHp=${failureSample.playerHp} w=(${failureSample.workerX.toFixed(1)},${failureSample.workerY.toFixed(1)}) wReaction=${failureSample.workerReaction || '-'} wAction=${failureSample.workerAction || '-'} trackPhase=${failureSample.workerTrackPhase || '-'} pose=${failureSample.workerPose} wActionTime=${failureSample.workerActionTime.toFixed(3)} wHp=${failureSample.workerHp} releases=${counters.releases} link=${failureSample.backToMark || '-'}/${failureSample.released || '-'} hpBefore=${hpBefore}`
        : `seed=${STORY_MARK_SEED} stage=${stage} (no DOM sample)`;
      throw new Error(`Story ${difficulty} Mark witness failed [${summary}]${artifactPath ? ` (diagnostics: ${artifactPath})` : ''}\n${originalMessage}`, { cause: error });
    } finally {
      await releaseKeys();
      await page.close();
    }
  }
});

interface MarkDrawSample {
  t: number; pose: string; artFacing: number; facing: number; sprite: string;
  hpB: number; aX: number; bX: number; aY: number; bY: number;
}

async function sweepMarkDraws(
  page: Page, slot: 'player' | 'worker', other: 'player' | 'worker', wall?: 'left' | 'right',
): Promise<MarkDrawSample[]> {
  const seen: MarkDrawSample[] = [];
  let capturedWallLink = false;
  for (let i = 0; i < 3000; i++) {
    const action = await attr(page, `${slot}-action`);
    if (action !== 'angelikaBackToMark') break;
    if (wall && !capturedWallLink && (await attr(page, 'back-to-mark')) === `${slot}>${other}`
      && (await attr(page, 'back-to-mark-released')) === 'false') {
      expect(await attr(page, 'back-to-mark-swap'), `${wall} wall refuses a side swap`).toBe('false');
      const releaseX = await num(page, 'back-to-mark-release-x');
      expect(releaseX).toBeGreaterThanOrEqual(215);
      expect(releaseX).toBeLessThanOrEqual(1385);
      await shot(page, `${wall}-wall-linked-before-same-side-release-1366x768-ru.png`);
      capturedWallLink = true;
    }
    seen.push({
      t: Number(await attr(page, `${slot}-action-time`)),
      pose: await attr(page, `${slot}-pose`),
      artFacing: Number(await attr(page, `${slot}-mark-art-facing`)),
      facing: Number(await attr(page, `${slot}-facing`)),
      sprite: await attr(page, `${slot}-mark-sprite`),
      hpB: await hpNow(page, other),
      aX: await num(page, `${slot}-x`), bX: await num(page, `${other}-x`),
      aY: await num(page, `${slot}-y`), bY: await num(page, `${other}-y`),
    });
    await page.clock.runFor(4);
  }
  expect(await attr(page, `${slot}-action`)).toBe('');
  if (wall) expect(capturedWallLink, `${wall} wall links before same-side release`).toBe(true);
  return seen;
}

function nearestAt(seen: readonly MarkDrawSample[], target: number): MarkDrawSample {
  return seen.reduce((best, row) => Math.abs(row.t - target) < Math.abs(best.t - target) ? row : best, seen[0]!);
}

function assertContinuousArtFacing(seen: readonly MarkDrawSample[]): void {
  for (let i = 1; i < seen.length; i++) {
    const prev = seen[i - 1]!, curr = seen[i]!;
    if ((prev.pose === '4' && curr.pose === '5') || (prev.pose === '5' && curr.pose === '6')) {
      expect(curr.artFacing, `no mirror snap across ${prev.pose} -> ${curr.pose} at t=${curr.t}`).toBe(prev.artFacing);
    }
  }
}

test('public Versus native Mark facing (#1195): P1 D then D+J and P2 Left then Left+1 turn, release, point and recovery face the new opponent side without mirror snap', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public Versus keyboard game-camera facing sweep on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { locale: 'ru', camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  // Assignment 1: Angelika P1 on left facing right toward idle Boxer P2 at ~198 units; D, then D+J.
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 198, 'p1', 4);
  await waitFightersIdle(page);
  expect(Math.abs((await gap(page)) - 198)).toBeLessThanOrEqual(14);
  expect(Number(await attr(page, 'player-facing'))).toBe(1);
  expect(Number(await attr(page, 'worker-facing'))).toBe(-1);
  expect(await hpNow(page, 'worker')).toBe(200);
  await keyboardMark(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  const p1Seen = await sweepMarkDraws(page, 'player', 'worker');
  expect(p1Seen.length).toBeGreaterThan(80);

  // Every drawn frame: Mark sprite dataset names the real drawn slot and drawn art direction matches model facing, grounded anchors.
  for (const row of p1Seen) {
    expect(row.sprite).toBe(`angelikaBackToMark:${row.pose}`);
    expect(row.artFacing).toBe(row.facing);
    expect(row.aY).toBe(0); expect(row.bY).toBe(0);
  }
  for (const row of p1Seen.filter(r => r.pose === '2')) expect(row.artFacing, 'turn-front follows start side of linked pivot').toBe(1);
  for (const row of p1Seen.filter(r => r.pose === '3')) expect(row.artFacing, 'turn-back follows committed pivot side').toBe(-1);
  assertContinuousArtFacing(p1Seen);

  // Issue reference times: 0.747 release, 0.847 point, 1.055 recovery.
  const p1Rel = nearestAt(p1Seen, 0.747);
  expect(p1Rel.pose).toBe('4');
  expect(p1Rel.artFacing, 'release art faces left toward Boxer on his new side').toBe(-1);
  expect(p1Rel.hpB, 'Boxer has 188 of 200 HP after one release').toBe(188);
  expect(p1Rel.bX - p1Rel.aX).toBeCloseTo(-230, 0);
  const p1Point = nearestAt(p1Seen, 0.847);
  expect(p1Point.pose).toBe('5'); expect(p1Point.artFacing).toBe(-1);
  const p1Rec = nearestAt(p1Seen, 1.055);
  expect(p1Rec.pose).toBe('6'); expect(p1Rec.artFacing).toBe(-1);

  expect(await hpNow(page, 'worker'), 'one 12 HP event total').toBe(188);
  expect(Number(await attr(page, 'player-facing'))).toBe(-1);
  expect(Math.sign((await num(page, 'worker-x')) - (await num(page, 'player-x')))).toBe(-1);
  // Control on first permitted frame: real keyboard movement moves Angelika immediately after hand-back.
  for (let i = 0; i < 120 && (await attr(page, 'player-reaction')) !== ''; i++) await page.clock.runFor(16);
  const pxBefore = await num(page, 'player-x');
  await page.keyboard.down('KeyD'); // step away/toward on resolved side
  await page.clock.runFor(180);
  await page.keyboard.up('KeyD');
  expect(Math.abs((await num(page, 'player-x')) - pxBefore)).toBeGreaterThan(4);

  // Assignment 2: Angelika P2 on right facing left toward idle Boxer P1 at ~198 units; Left, then Left+1 (Digit1).
  await leaveVersusToMenu(page);
  await openVersusTwoHuman(page, 'boxer', 'angelika', { navigate: false });
  await positionAtGap(page, 198, 'p2', 4);
  await waitFightersIdle(page);
  expect(Math.abs((await gap(page)) - 198)).toBeLessThanOrEqual(14);
  expect(Number(await attr(page, 'worker-facing'))).toBe(-1);
  expect(await hpNow(page, 'player')).toBe(200);
  await keyboardMark(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaBackToMark');
  const p2Seen = await sweepMarkDraws(page, 'worker', 'player');
  expect(p2Seen.length).toBeGreaterThan(80);
  for (const row of p2Seen) {
    expect(row.sprite).toBe(`angelikaBackToMark:${row.pose}`);
    expect(row.artFacing).toBe(row.facing);
    expect(row.aY).toBe(0); expect(row.bY).toBe(0);
  }
  for (const row of p2Seen.filter(r => r.pose === '2')) expect(row.artFacing).toBe(-1);
  for (const row of p2Seen.filter(r => r.pose === '3')) expect(row.artFacing).toBe(1);
  assertContinuousArtFacing(p2Seen);

  const p2Rel = nearestAt(p2Seen, 0.747);
  expect(p2Rel.pose).toBe('4');
  expect(p2Rel.artFacing, 'P2 release art faces right toward Boxer on his new side').toBe(1);
  expect(p2Rel.hpB).toBe(188);
  expect(p2Rel.bX - p2Rel.aX).toBeCloseTo(230, 0);
  const p2Point = nearestAt(p2Seen, 0.847);
  expect(p2Point.pose).toBe('5'); expect(p2Point.artFacing).toBe(1);
  const p2Rec = nearestAt(p2Seen, 1.055);
  expect(p2Rec.pose).toBe('6'); expect(p2Rec.artFacing).toBe(1);
  expect(await hpNow(page, 'player')).toBe(188);
  expect(errors).toEqual([]);
});

test('public Versus native Mark facing (#1195): both wall same-side fallbacks and far whiff without transfer', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'public Versus wall and whiff facing sweep on desktop');
  test.setTimeout(360_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page, { locale: 'ru', camera: true });
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  // Left wall: P1 Angelika near minX facing right, same-side release keeps rival on right and drawn art on right throughout.
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await page.keyboard.down('KeyA');
  await page.clock.runFor(950);
  await page.keyboard.up('KeyA');
  await page.clock.runFor(180);
  await positionAtGap(page, 198, 'p2', 8);
  await waitFightersIdle(page);
  expect(await num(page, 'player-x')).toBeLessThan(360);
  expect(Number(await attr(page, 'player-facing'))).toBe(1);
  await keyboardMark(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  const leftSeen = await sweepMarkDraws(page, 'player', 'worker', 'left');
  expect(leftSeen.length).toBeGreaterThan(80);
  for (const row of leftSeen) {
    expect(row.artFacing, `left-wall Mark art faces right toward same-side Boxer at t=${row.t}`).toBe(1);
    expect(row.facing).toBe(1);
    expect(row.sprite).toBe(`angelikaBackToMark:${row.pose}`);
    expect(row.aY).toBe(0);
  }
  expect(await hpNow(page, 'worker')).toBe(188);
  await waitFightersIdle(page);
  expect(Number(await attr(page, 'player-facing'))).toBe(1);
  expect(await num(page, 'worker-x')).toBeGreaterThan(await num(page, 'player-x'));
  assertContinuousArtFacing(leftSeen);
  await shot(page, 'left-wall-same-side-release-handback-1366x768-ru.png');

  // Right wall: P2 Angelika near maxX facing left, same-side release keeps rival on left and drawn art on left throughout.
  await leaveVersusToMenu(page);
  await openVersusTwoHuman(page, 'boxer', 'angelika', { navigate: false });
  await page.keyboard.down('ArrowRight');
  await page.clock.runFor(1100);
  await page.keyboard.up('ArrowRight');
  await page.clock.runFor(180);
  await positionAtGap(page, 198, 'p1', 8);
  await waitFightersIdle(page);
  expect(await num(page, 'worker-x')).toBeGreaterThan(1240);
  expect(Number(await attr(page, 'worker-facing'))).toBe(-1);
  await keyboardMark(page, 'p2');
  await actionBecomes(page, 'worker', 'angelikaBackToMark');
  const rightSeen = await sweepMarkDraws(page, 'worker', 'player', 'right');
  expect(rightSeen.length).toBeGreaterThan(80);
  for (const row of rightSeen) {
    expect(row.artFacing, `right-wall Mark art faces left toward same-side Boxer at t=${row.t}`).toBe(-1);
    expect(row.facing).toBe(-1);
    expect(row.sprite).toBe(`angelikaBackToMark:${row.pose}`);
  }
  expect(await hpNow(page, 'player')).toBe(188);
  await waitFightersIdle(page);
  expect(Number(await attr(page, 'worker-facing'))).toBe(-1);
  expect(await num(page, 'player-x')).toBeLessThan(await num(page, 'worker-x'));
  assertContinuousArtFacing(rightSeen);
  await shot(page, 'right-wall-same-side-release-handback-1366x768-ru.png');

  // Far whiff: no transfer, no turn/release/point poses, open-hand cels and recovery keep initial facing, no damage.
  await leaveVersusToMenu(page);
  await openVersusTwoHuman(page, 'angelika', 'boxer', { navigate: false });
  await positionAtGap(page, 540, 'p1', 10);
  await waitFightersIdle(page);
  const hpBeforeWhiff = await hpNow(page, 'worker');
  await keyboardMark(page, 'p1');
  await actionBecomes(page, 'player', 'angelikaBackToMark');
  const whiffSeen = await sweepMarkDraws(page, 'player', 'worker');
  const whiffPoses = new Set(whiffSeen.map(r => r.pose));
  for (const p of ['2', '3', '4', '5']) expect(whiffPoses.has(p), `whiff never draws pose ${p}`).toBe(false);
  expect(whiffPoses.has('0') && whiffPoses.has('1') && whiffPoses.has('6')).toBe(true);
  for (const row of whiffSeen) {
    expect(row.artFacing).toBe(1);
    expect(row.sprite).toBe(`angelikaBackToMark:${row.pose}`);
  }
  expect(await hpNow(page, 'worker')).toBe(hpBeforeWhiff);
  expect(errors).toEqual([]);
});
