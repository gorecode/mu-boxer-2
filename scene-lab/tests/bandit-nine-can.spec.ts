import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { pinRoundSeed } from './round-seed.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration, winBanditFight } from './gamepad-helpers.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Bandit's Red '9' can and small recovery («Красная девятка», #1130) on real
 * browser hosts at game camera: real keyboard, emulated gamepad and CDP touch
 * relative Forward → Back + Heavy in both facings with pinned specials-v1 cels
 * and supplied unmirrored left-facing drawings (`banditNineCanLeft`); one round
 * charge spent at reveal; 8% max HP heal rounded and capped at max HP only at
 * completion frame; no defensive coverage; intended defensive answer (strike
 * interrupt before heal) and whiffed answer; recovery; full HP / illegal / spent
 * charge refusals; pause/resume; ordinary Heavy and nine normals intact; named
 * `bandit` CPU in non-training stand, Versus CPU, active Free Practice CPU and
 * real Story finale at `mfc-manager-office` with win → epilogue preserved;
 * viewer/pause guide, visible charge cue and responsive viewports.
 */

const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1130');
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

const settings = (page: Page, options: { locale?: 'ru' | 'en'; difficulty?: 'street' | 'warmup' } = {}): Promise<void> =>
  page.addInitScript(({ locale, difficulty, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { locale: options.locale ?? 'ru', difficulty: options.difficulty ?? 'street', p1: P1_KEYS, p2: P2_KEYS }).then(() => undefined);

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 120 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function loadStand(page: Page, lineup: { p1?: string; p2?: string } = {}, options: { locale?: 'ru' | 'en'; difficulty?: 'street' | 'warmup' } = {}): Promise<void> {
  await settings(page, options);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText(options.locale === 'en' ? 'START THE FIGHT →' : 'НАЧАТЬ БОЙ →', { timeout: 30_000 });
  if (lineup.p1) await page.locator('#lineup-p1').selectOption(lineup.p1);
  if (lineup.p2) await page.locator('#lineup-p2').selectOption(lineup.p2);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await expect(page.locator('#training-mode')).not.toBeChecked();
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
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
  for (let i = 0; i < 150; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function openVersusCpuP2(page: Page): Promise<void> {
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();
  await page.locator('#versus-mode-cpu').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator('#versus-card-boxer').click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-edit-p2').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-bandit').click();
  await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  for (let i = 0; i < 150; i++) {
    if ((await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 12): Promise<number> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 260; i++) {
    const meX = await num(page, `${meSlot}-x`), otherX = await num(page, `${otherSlot}-x`);
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(60);
      const settled = await gap(page);
      if (Math.abs(settled - target) <= tolerance + 8) {
        await page.clock.runFor(200);
        return settled;
      }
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
  return gap(page);
}

/** Real keyboard relative Forward → Back + Heavy on chosen human seat, relative to its current facing. */
async function keyboardCan(page: Page, seat: 'p1' | 'p2' = 'p1', options: { backHeld?: boolean } = {}): Promise<void> {
  const meSlot = seat === 'p1' ? 'player' : 'worker', otherSlot = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = Number(await arena(page).getAttribute(`data-${meSlot}-facing`));
  const facing = rawFacing === 1 || rawFacing === -1 ? rawFacing
    : (await num(page, `${otherSlot}-x`)) >= (await num(page, `${meSlot}-x`)) ? 1 : -1;
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const heavyKey = seat === 'p1' ? 'KeyK' : 'Digit2';
  await page.keyboard.down(fwdKey);
  await page.clock.runFor(40);
  await page.keyboard.up(fwdKey);
  await page.clock.runFor(30);
  await page.keyboard.down(backKey);
  await page.clock.runFor(40);
  if (options.backHeld === false) await page.keyboard.up(backKey);
  await page.clock.runFor(20);
  await page.keyboard.down(heavyKey);
  await page.clock.runFor(30);
  await page.keyboard.up(heavyKey);
  if (options.backHeld !== false) await page.keyboard.up(backKey);
}

async function actionBecomes(page: Page, seat: 'player' | 'worker', value: string | null): Promise<void> {
  for (let i = 0; i < 90; i++) {
    if ((await attr(page, `${seat}-action`)) === (value ?? '')) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${seat}-action`)).toBe(value ?? '');
}

async function actionClears(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 300 && (await attr(page, `${seat}-action`)) !== ''; i++) await page.clock.runFor(20);
  expect(await attr(page, `${seat}-action`)).toBe('');
}

/** Waits until a seat has no action, no reaction and no stun so voluntary gate can accept. */
async function settleFree(page: Page, seat: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if ((await attr(page, `${seat}-action`)) === '' && (await attr(page, `${seat}-reaction`)) === '' && Number(await attr(page, `${seat}-stun`) || '0') <= 0) {
      await page.clock.runFor(140); // clear any input buffer tail
      return;
    }
    await page.clock.runFor(30);
  }
}

/** Drives the opposing human seat's real keyboard to hit Bandit below `maxTargetHp` (well above KO) with crouching low strikes. */
async function hurtBanditWithRealInput(page: Page, banditSlot: 'player' | 'worker', maxTargetHp = 76): Promise<number> {
  const attackerSeat = banditSlot === 'player' ? 'p2' : 'p1';
  const otherSlot = banditSlot === 'player' ? 'worker' : 'player';
  const rightKey = attackerSeat === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = attackerSeat === 'p1' ? 'KeyA' : 'ArrowLeft';
  const downKey = attackerSeat === 'p1' ? 'KeyS' : 'ArrowDown';
  const lightKey = attackerSeat === 'p1' ? 'KeyJ' : 'Digit1';
  for (let i = 0; i < 200; i++) {
    const hp = await hpNow(page, banditSlot);
    if (hp <= maxTargetHp) return hp;
    const aX = await num(page, `${otherSlot}-x`), bX = await num(page, `${banditSlot}-x`);
    const g = Math.abs(bX - aX);
    if (g > 175) {
      const key = bX > aX ? rightKey : leftKey;
      await page.keyboard.down(key);
      await page.clock.runFor(40);
      await page.keyboard.up(key);
      await page.clock.runFor(40);
    } else {
      await page.keyboard.down(downKey);
      await page.clock.runFor(40);
      await page.keyboard.down(lightKey);
      await page.clock.runFor(28);
      await page.keyboard.up(lightKey);
      await page.clock.runFor(60);
      await page.keyboard.up(downKey);
      await page.clock.runFor(240);
    }
  }
  throw new Error(`opponent real input never brought Bandit (${banditSlot}) HP <= ${maxTargetHp} (hp=${await hpNow(page, banditSlot)})`);
}

interface Diag {
  phase: string; px: number; wx: number; pAct: string; wAct: string; pReact: string; wReact: string;
  wHp: number; pHp: number; wCanCharge: string; wCanLastHeal: string; wCanHealed: string; pCanCharge: string;
}

/** Single browser round-trip reading all diagnostic fields of both seats and HUD charge. */
async function diag(page: Page): Promise<Diag> {
  return arena(page).evaluate(el => {
    const g = (k: string): string => el.getAttribute(k) ?? '';
    const hpOf = (seat: string): number => {
      const bar = document.getElementById(`${seat}-health`);
      const v = bar?.getAttribute('aria-valuenow');
      if (v !== null && v !== undefined && v !== '') return Number(v);
      const txt = (document.getElementById(`${seat}-hp`)?.textContent ?? '0/0').split('/')[0]!;
      return Number(txt.trim());
    };
    return {
      phase: g('data-phase'), px: Number(g('data-player-x')), wx: Number(g('data-worker-x')),
      pAct: g('data-player-action'), wAct: g('data-worker-action'),
      pReact: g('data-player-reaction'), wReact: g('data-worker-reaction'),
      wHp: hpOf('worker'), pHp: hpOf('player'),
      wCanCharge: g('data-worker-can-charge'), wCanLastHeal: g('data-worker-can-last-heal'), wCanHealed: g('data-worker-can-healed'),
      pCanCharge: g('data-player-can-charge'),
    };
  });
}

/** Diffed trusted keyboard state: only transitions send real CDP key events. */
function keyDriver(page: Page) {
  const held = new Set<string>();
  const apply = async (next: ReadonlySet<string>): Promise<void> => {
    for (const k of [...held]) if (!next.has(k)) { await page.keyboard.up(k); held.delete(k); }
    for (const k of next) if (!held.has(k)) { await page.keyboard.down(k); held.add(k); }
  };
  return { apply, releaseAll: () => apply(new Set<string>()) };
}

/**
 * Real keyboard route bringing named `bandit` CPU below half HP through genuine
 * combat (crouching guard + low strikes during recovery — the `winBanditFight`
 * route) and then opening real interruptible separation with back-dodge + away
 * walk until the production policy itself starts Red 9 can. Adaptive beat/escape
 * states also survive Free Practice between-exchange vitals refill.
 */
async function driveCpuCanStart(page: Page, options: { maxRounds?: number } = {}): Promise<number> {
  const kd = keyDriver(page);
  const maxRounds = options.maxRounds ?? 2;
  for (let round = 0; round < maxRounds; round++) {
    let lastDodgeMs = -1000, elapsedMs = 0;
    for (let i = 0; i < 1400; i++) {
      const d = await diag(page);
      if (d.wAct === 'banditNineCan') { await kd.releaseAll(); return d.wHp; }
      if (d.phase !== 'fighting') {
        // Round transition outside non-training hosts should not be silently ignored.
        if (options.maxRounds === undefined) throw new Error(`left fighting phase while driving CPU can (phase=${d.phase}, wHp=${d.wHp}, pHp=${d.pHp})`);
        break;
      }
      const g = Math.abs(d.wx - d.px), toRight = d.wx > d.px;
      if (d.wHp <= 38 && d.wCanCharge !== '0') {
        // Separation escape with real back-dodge bursts (KeyU with away direction) and away walk.
        const move = new Set<string>();
        if (g < 426) move.add(toRight ? 'KeyA' : 'KeyD');
        else if (g > 464) move.add(toRight ? 'KeyD' : 'KeyA');
        if (g < 426 && elapsedMs - lastDodgeMs >= 55) {
          const withU = new Set(move); withU.add('KeyU');
          await kd.apply(withU);
          await page.clock.runFor(14);
          await kd.apply(move);
          await page.clock.runFor(12);
          elapsedMs += 26; lastDodgeMs = elapsedMs;
        } else {
          await kd.apply(move);
          await page.clock.runFor(24);
          elapsedMs += 24;
        }
      } else if (d.wHp < 120 && d.wCanCharge === '1') {
        // Below threshold but above initial escape band: keep opening separation with dodge-away.
        const move = new Set<string>();
        if (g < 426) move.add(toRight ? 'KeyA' : 'KeyD');
        else if (g > 464) move.add(toRight ? 'KeyD' : 'KeyA');
        if (g < 426 && elapsedMs - lastDodgeMs >= 55) {
          const withU = new Set(move); withU.add('KeyU');
          await kd.apply(withU); await page.clock.runFor(14); await kd.apply(move); await page.clock.runFor(12);
          elapsedMs += 26; lastDodgeMs = elapsedMs;
        } else {
          await kd.apply(move); await page.clock.runFor(24); elapsedMs += 24;
        }
      } else {
        // Beat mode: `winAngelikaFight` crouching-guard + low counterstrike policy (lands `low` hits through guard gaps).
        const toward = g > 150, threaten = d.wAct !== '';
        const keys = new Set<string>();
        if (toward && d.wx < d.px) keys.add('KeyA');
        if (toward && d.wx > d.px) keys.add('KeyD');
        if (threaten) keys.add('KeyL');
        if (!toward || threaten) keys.add('KeyS');
        if (!toward && !threaten && d.pAct === '' && d.pReact === '') {
          const withJ = new Set(keys); withJ.add('KeyJ');
          await kd.apply(withJ); await page.clock.runFor(30); await kd.apply(keys); elapsedMs += 30;
        } else {
          await kd.apply(keys); await page.clock.runFor(20); elapsedMs += 20;
        }
      }
    }
  }
  await kd.releaseAll();
  throw new Error(`named CPU never started Red 9 can after drive (diag=${JSON.stringify(await diag(page))})`);
}

/** Steers real keyboard keys to open a genuine gap >= minGap (moving whichever seat has wall room away). */
async function moveOpponentFar(page: Page, minGap: number): Promise<void> {
  const kd = keyDriver(page);
  for (let i = 0; i < 500; i++) {
    const d = await diag(page);
    const g = Math.abs(d.wx - d.px);
    if (g >= minGap) { await kd.releaseAll(); return; }
    // Either increase wx (ArrowRight on p2) or decrease px (KeyA on p1) for wx>px ordering, and vice versa.
    const keys = new Set<string>();
    if (d.wx >= d.px) {
      if (d.wx < 1330) keys.add('ArrowRight');
      else keys.add('KeyA');
      // If KeyA on p1 would push px toward left wall without room, ArrowRight already chosen above when room.
      if (d.wx >= 1330 && d.px > 250) { keys.clear(); keys.add('KeyA'); }
    } else {
      if (d.wx > 270) keys.add('ArrowLeft');
      else keys.add('KeyD');
      if (d.wx <= 270 && d.px < 1350) { keys.clear(); keys.add('KeyD'); }
    }
    await kd.apply(keys);
    await page.clock.runFor(30);
  }
  await kd.releaseAll();
  throw new Error(`never opened gap to ${minGap} (gap=${await gap(page)})`);
}

async function settleBothFree(page: Page): Promise<void> {
  for (let i = 0; i < 200; i++) {
    const d = await diag(page);
    if (!d.pAct && !d.wAct && !d.pReact && !d.wReact) { await page.clock.runFor(150); return; }
    await page.clock.runFor(30);
  }
}

async function canSpriteShot(page: Page, slot: 'player' | 'worker', sprite: string | readonly string[], fileName: string): Promise<void> {
  const accepted = typeof sprite === 'string' ? [sprite] : sprite;
  for (let i = 0; i < 200; i++) {
    if (accepted.includes(await attr(page, `${slot}-can-sprite`))) {
      await expect(arena(page)).toHaveAttribute('data-camera', 'on');
      await page.screenshot({ path: path.join(shots(), fileName) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`can sprite ${accepted.join('|')} never appeared (got ${await attr(page, `${slot}-can-sprite`)}, action=${await attr(page, `${slot}-action`)})`);
}

async function completeHealWitness(page: Page, slot: 'player' | 'worker', hpBefore: number, shotName?: string): Promise<void> {
  const hpText = await page.locator(`#${slot}-hp`).innerText();
  const maxHp = Number(hpText.split('/')[1]!.trim());
  const expected = Math.min(maxHp - hpBefore, Math.max(1, Math.round(maxHp * 0.08)));
  // Before completion frame the heal must not have happened.
  for (let i = 0; i < 200; i++) {
    const t = Number(await attr(page, `${slot}-action-time`));
    if ((await attr(page, `${slot}-action`)) !== 'banditNineCan' || t >= 0.575) break;
    expect(await hpNow(page, slot), 'no heal before completion window').toBe(hpBefore);
    await page.clock.runFor(8);
  }
  for (let i = 0; i < 200; i++) {
    if (Number(await attr(page, `${slot}-can-last-heal`)) > 0) {
      const lastHeal = Number(await attr(page, `${slot}-can-last-heal`));
      const hpAtHeal = await hpNow(page, slot);
      expect(lastHeal, 'heal amount is exact 8% max HP formula').toBe(expected);
      expect(hpAtHeal, 'HP increased by exact heal amount').toBe(hpBefore + expected);
      if (shotName) {
        await expect(arena(page)).toHaveAttribute('data-camera', 'on');
        await page.screenshot({ path: path.join(shots(), shotName) });
      }
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`completion heal never landed (hpBefore=${hpBefore}, hp=${await hpNow(page, slot)}, lastHeal=${await attr(page, `${slot}-can-last-heal`)})`);
}

test.beforeAll(() => {
});

test('stand at full HP, held guard and held crouch refuse real keyboard chord without spending visible charge cue (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'stand refusal contracts on desktop');
  test.setTimeout(120_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  expect(await hpNow(page, 'player')).toBe(240);
  await expect(page.locator('#player-can-charge')).toBeVisible();
  await expect(page.locator('#player-can-charge-label')).toHaveText('БАНКА 9');
  await expect(page.locator('#player-can-charge-value')).toHaveText('1');
  await expect(arena(page)).toHaveAttribute('data-player-can-charge', '1');

  await keyboardCan(page, 'p1');
  let sawCan = false;
  for (let i = 0; i < 60; i++) {
    if ((await attr(page, 'player-action')) === 'banditNineCan') sawCan = true;
    await page.clock.runFor(20);
  }
  expect(sawCan, 'full HP never starts Red 9 can').toBe(false);
  expect(await attr(page, 'player-can-charge'), 'full HP refusal keeps charge').toBe('1');
  await expect(page.locator('#player-can-charge-value')).toHaveText('1');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots(), 'can-denied-full-hp-game-camera-1366x768-ru.png') });

  // Held guard chord refuses (no nine-can, no ordinary heavy, no charge spent).
  await page.keyboard.down('KeyL');
  await page.clock.runFor(30);
  await keyboardCan(page, 'p1');
  await page.clock.runFor(400);
  await page.keyboard.up('KeyL');
  await page.clock.runFor(300);
  expect(await attr(page, 'player-action')).not.toBe('banditNineCan');
  expect(await attr(page, 'player-can-charge')).toBe('1');

  // Held crouch with Heavy answers crouching heavy normal (or refuses), never Red 9 can.
  await page.keyboard.down('KeyS');
  await page.clock.runFor(60);
  await page.keyboard.down('KeyK');
  await page.clock.runFor(30);
  await page.keyboard.up('KeyK');
  await page.clock.runFor(60);
  expect(await attr(page, 'player-action')).not.toBe('banditNineCan');
  await page.keyboard.up('KeyS');
  expect(await attr(page, 'player-can-charge')).toBe('1');
  expect(errors).toEqual([]);
});

test('Versus two-human p1 facing right: real keyboard heals 8% once at completion frame, recovery, second chord refused and Heavy intact (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus human keyboard contract on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await hurtBanditWithRealInput(page, 'player', 190);
  await positionAtGap(page, 300, 'p1');
  await settleFree(page, 'player');
  const hpBefore = await hpNow(page, 'player');
  expect(hpBefore).toBeLessThan(240);
  expect(hpBefore).toBeGreaterThan(120);

  await keyboardCan(page, 'p1', { backHeld: false });
  await actionBecomes(page, 'player', 'banditNineCan');
  expect(await attr(page, 'player-facing')).toBe('1');
  expect(await attr(page, 'player-can-charge')).toBe('0');
  await expect(page.locator('#player-can-charge-value')).toHaveText('0');
  await expect(page.locator('#player-technique')).toContainText('КРАСНАЯ ДЕВЯТКА');
  await canSpriteShot(page, 'player', 'banditNineCan:0', 'can-draw-right-game-camera-1366x768-ru.png');
  await canSpriteShot(page, 'player', 'banditNineCan:1', 'can-tear-right-game-camera-1366x768-ru.png');
  await completeHealWitness(page, 'player', hpBefore, 'can-heal-right-game-camera-1366x768-ru.png');
  await actionClears(page, 'player');
  const hpAfterHeal = await hpNow(page, 'player');
  expect(await attr(page, 'player-can-charge')).toBe('0');

  // Second chord after recovery is refused with spent charge; ordinary neutral Heavy still works.
  await keyboardCan(page, 'p1');
  for (let i = 0; i < 40; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditNineCan');
    await page.clock.runFor(20);
  }
  await settleFree(page, 'player');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots(), 'can-second-chord-denied-game-camera-1366x768-ru.png') });
  await page.keyboard.down('KeyK'); await page.clock.runFor(30); await page.keyboard.up('KeyK');
  await actionBecomes(page, 'player', 'banditHeavyDrop');
  expect(hpAfterHeal).toBeGreaterThan(hpBefore);
  expect(errors).toEqual([]);
});

test('Versus two-human p2 facing left: supplied left can cels drawn unflipped (white 9 upright) and heal once (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'left-facing art binding on Versus desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'boxer', 'bandit');
  expect(await attr(page, 'worker-facing')).toBe('-1');
  await hurtBanditWithRealInput(page, 'worker', 76);
  await positionAtGap(page, 280, 'p2');
  await settleFree(page, 'worker');
  const hpBefore = await hpNow(page, 'worker');
  expect(hpBefore).toBeLessThan(240);

  await keyboardCan(page, 'p2', { backHeld: true });
  await actionBecomes(page, 'worker', 'banditNineCan');
  expect(await attr(page, 'worker-can-charge')).toBe('0');
  await canSpriteShot(page, 'worker', 'banditNineCanLeft:0', 'can-draw-left-unmirrored-game-camera-1366x768-ru.png');
  expect(await attr(page, 'worker-facing')).toBe('-1');
  await canSpriteShot(page, 'worker', 'banditNineCanLeft:1', 'can-tear-left-unmirrored-game-camera-1366x768-ru.png');
  await completeHealWitness(page, 'worker', hpBefore);
  expect(await attr(page, 'worker-can-sprite')).toBe('banditNineCanLeft:2');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots(), 'can-heal-left-unmirrored-game-camera-1366x768-ru.png') });
  await actionClears(page, 'worker');
  expect(await attr(page, 'worker-can-charge')).toBe('0');
  expect(errors).toEqual([]);
});

test('Versus intended defensive answer: real opponent jab interrupts before heal while revealed charge stays spent (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'interrupt defensive answer on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await hurtBanditWithRealInput(page, 'player', 76);
  await positionAtGap(page, 170, 'p1');
  await settleFree(page, 'player');
  const hpBeforeCast = await hpNow(page, 'player');
  await keyboardCan(page, 'p1', { backHeld: false });
  await actionBecomes(page, 'player', 'banditNineCan');
  expect(await attr(page, 'player-can-charge')).toBe('0');

  // Defender's real crouching low strike lands before 0.58 s completion and cancels pending heal.
  await page.keyboard.down('ArrowDown'); await page.clock.runFor(40);
  await page.keyboard.down('Digit1'); await page.clock.runFor(28); await page.keyboard.up('Digit1');
  await page.clock.runFor(60); await page.keyboard.up('ArrowDown');
  let interrupted = false;
  for (let i = 0; i < 80; i++) {
    await page.clock.runFor(12);
    if ((await attr(page, 'player-action')) !== 'banditNineCan') {
      interrupted = Number(await attr(page, 'player-can-healed')) === 0 && Number(await attr(page, 'player-can-last-heal')) === 0;
      break;
    }
  }
  expect(interrupted, 'opponent strike before completion interrupted cast without heal').toBe(true);
  expect(await attr(page, 'player-can-pending')).toBe('0');
  expect(await attr(page, 'player-can-healed')).toBe('0');
  expect(await attr(page, 'player-can-charge'), 'revealed can charge remains spent after interruption').toBe('0');
  const hpAfterHit = await hpNow(page, 'player');
  expect(hpAfterHit, 'Bandit took strike damage rather than healing').toBeLessThan(hpBeforeCast);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await page.screenshot({ path: path.join(shots(), 'can-interrupted-defensive-answer-game-camera-1366x768-ru.png') });
  await page.clock.runFor(1500);
  expect(await hpNow(page, 'player')).toBeLessThanOrEqual(hpAfterHit);
  expect(errors).toEqual([]);
});

test('Versus opponent whiffed answer misses from afar and pause/resume freezes then completes heal (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'whiff answer and pause on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusTwoHuman(page, 'bandit', 'boxer');
  await hurtBanditWithRealInput(page, 'player', 76);
  await moveOpponentFar(page, 620);
  await settleBothFree(page);
  expect(await gap(page), 'genuine far separation for opponent whiff').toBeGreaterThanOrEqual(600);
  const hpBefore = await hpNow(page, 'player');

  await keyboardCan(page, 'p1', { backHeld: false });
  await actionBecomes(page, 'player', 'banditNineCan');

  // Pause mid-sequence while opponent is idle: freezes action time and pending heal.
  await page.keyboard.press('Escape');
  await waitPhase(page, 'paused');
  const pausedTime = await attr(page, 'player-action-time'), pausedHp = await hpNow(page, 'player');
  await page.clock.runFor(1200);
  expect(await attr(page, 'player-action-time')).toBe(pausedTime);
  expect(await hpNow(page, 'player')).toBe(pausedHp);
  await page.screenshot({ path: path.join(shots(), 'can-pause-mid-sequence-1366x768-ru.png') });
  await page.locator('#resume').click();
  await waitPhase(page, 'fighting');

  // After resume opponent throws real light jabs from far (>600 px): they whiff in the air and heal completes.
  await page.keyboard.down('Digit1'); await page.clock.runFor(26); await page.keyboard.up('Digit1');
  await page.clock.runFor(180);
  await page.keyboard.down('Digit1'); await page.clock.runFor(26); await page.keyboard.up('Digit1');

  await completeHealWitness(page, 'player', hpBefore, 'can-whiff-answer-heals-game-camera-1366x768-ru.png');
  await actionClears(page, 'player');
  expect(await hpNow(page, 'player')).toBeGreaterThan(hpBefore);
  expect(errors).toEqual([]);
});

test('emulated pad relative Forward → Back + Heavy starts Red 9 can at game camera and heals (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'emulated pad route on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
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
  // Warmup stand gives Officer's first real bullet a clean post-hit recovery lull for the full 0.58 s cast.
  await loadStand(page, { p1: 'bandit', p2: 'officer' }, { difficulty: 'warmup' });
  const padButton = (index: number, pressed: boolean) => page.evaluate(({ i, p }) => {
    (window as unknown as { __pads: { setButton(slot: number, index: number, pressed: boolean): void } }).__pads.setButton(0, i, p);
  }, { i: index, p: pressed });

  // Wake and ready the emulated pad BEFORE the bullet lands so no pad-wake delay eats the lull.
  for (let attempt = 0; attempt < 5 && !(await page.locator('#gamepad-state').innerText()).includes('ГОТОВ'); attempt++) {
    await padButton(0, true);
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
    await padButton(0, false);
    for (let f = 0; f < 4; f++) await page.clock.runFor(20);
  }
  await page.clock.runFor(150);
  expect(await page.locator('#gamepad-state').innerText()).toContain('ГОТОВ');
  await arena(page).focus();

  // Officer AI deals real damage from range below max HP.
  for (let i = 0; i < 1200 && (await hpNow(page, 'player')) >= 240; i++) await page.clock.runFor(20);
  // Cast immediately once the hit reaction/stun clears (no extra settle tail).
  for (let i = 0; i < 150; i++) {
    if ((await attr(page, 'player-reaction')) === '' && (await attr(page, 'player-action')) === '' && Number(await attr(page, 'player-stun') || '0') <= 0) break;
    await page.clock.runFor(16);
  }
  const hpBefore = await hpNow(page, 'player');
  expect(hpBefore, 'Officer AI damaged Bandit below max HP through real play').toBeLessThan(240);
  expect(hpBefore).toBeGreaterThan(0);

  // D-pad relative Forward then relative Back + Heavy (standard button 2) on current facing.
  const facing = Number(await attr(page, 'player-facing')) === -1 ? -1 : 1;
  const fwdBtn = facing === 1 ? 15 : 14, backBtn = facing === 1 ? 14 : 15;
  await padButton(fwdBtn, true); await page.clock.runFor(28); await padButton(fwdBtn, false); await page.clock.runFor(20);
  await padButton(backBtn, true); await page.clock.runFor(28);
  await padButton(2, true); await page.clock.runFor(24); await padButton(2, false); await padButton(backBtn, false);
  await actionBecomes(page, 'player', 'banditNineCan');
  await canSpriteShot(page, 'player', 'banditNineCan:0', 'can-pad-draw-game-camera-1366x768-ru.png');
  await completeHealWitness(page, 'player', hpBefore, 'can-pad-heal-game-camera-1366x768-ru.png');
  expect(await attr(page, 'player-can-charge')).toBe('0');
  expect(errors).toEqual([]);
});

test('named CPU Bandit on non-training stand starts Red 9 can below half HP at real separation and heals once (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'named CPU stand witness on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'boxer', p2: 'bandit' });
  await driveCpuCanStart(page);
  expect(await attr(page, 'worker-can-charge'), 'CPU spent charge at reveal').toBe('0');
  await canSpriteShot(page, 'worker', ['banditNineCan:0', 'banditNineCanLeft:0'], 'can-cpu-stand-draw-game-camera-1366x768-ru.png');
  const hpAtStart = await hpNow(page, 'worker');
  await completeHealWitness(page, 'worker', hpAtStart, 'can-cpu-stand-heal-game-camera-1366x768-ru.png');
  expect(await hpNow(page, 'worker')).toBeGreaterThan(hpAtStart);
  await actionClears(page, 'worker');

  // One charge per round: after this cast fully recovers, further passive seconds never produce a second can.
  for (let i = 0; i < 40; i++) {
    await page.clock.runFor(100);
    expect(await attr(page, 'worker-action')).not.toBe('banditNineCan');
    expect(await attr(page, 'worker-can-charge')).toBe('0');
  }
  expect(errors).toEqual([]);
});

test('named `bandit` CPU in Versus CPU seat starts Red 9 can on real Versus host (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus CPU host on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await openVersusCpuP2(page);
  await driveCpuCanStart(page);
  await expect(page.locator('.versus-fight')).toHaveAttribute('data-p2-controller', 'ai');
  expect(await attr(page, 'worker-can-charge')).toBe('0');
  await canSpriteShot(page, 'worker', ['banditNineCan:0', 'banditNineCanLeft:0'], 'can-versus-cpu-draw-game-camera-1366x768-ru.png');
  const hpAtStart = await hpNow(page, 'worker');
  await completeHealWitness(page, 'worker', hpAtStart, 'can-versus-cpu-heal-game-camera-1366x768-ru.png');
  expect(errors).toEqual([]);
});

test('Free Practice: human full HP refused on real chord and active CPU runs named policy with visible can charge cue (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Free Practice browser host checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/practice.html`);
  await expect(page.locator('#practice-lesson')).toBeAttached({ timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await arena(page).focus();

  const resumePractice = async () => {
    for (let i = 0; i < 6 && (await attr(page, 'phase')) !== 'fighting'; i++) {
      const resumeBtn = page.locator('#resume');
      if (await resumeBtn.isVisible()) await resumeBtn.click({ timeout: 5_000 });
      else await page.keyboard.press('Escape');
      await page.clock.runFor(30);
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'fighting', { timeout: 5_000 });
  };
  const pausePractice = async () => {
    for (let i = 0; i < 6 && (await attr(page, 'phase')) !== 'paused'; i++) {
      await page.keyboard.press('Escape');
      await page.clock.runFor(30);
    }
    await expect(arena(page)).toHaveAttribute('data-phase', 'paused', { timeout: 5_000 });
  };
  const applySetup = async (player: string, dummy: string, mode: string) => {
    await pausePractice();
    if ((await arena(page).getAttribute('data-practice-mode')) !== 'free') {
      await page.locator('#pause-card button[data-practice-mode="free"]').first().click({ timeout: 5_000 });
      await pausePractice();
      await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 5_000 });
    }
    await expect(page.locator('#practice-free-setup')).toBeVisible({ timeout: 5_000 });
    await page.locator(`#practice-free-setup button[data-player="${player}"]`).click({ timeout: 5_000 });
    await page.locator(`#practice-free-setup button[data-dummy="${dummy}"]`).click({ timeout: 5_000 });
    await page.locator(`#practice-free-setup button[data-mode="${mode}"]`).click({ timeout: 5_000 });
    await expect(arena(page)).toHaveAttribute('data-practice-mode', 'free', { timeout: 5_000 });
    await expect(arena(page)).toHaveAttribute('data-free-player', player, { timeout: 5_000 });
    await expect(arena(page)).toHaveAttribute('data-free-dummy-mode', mode, { timeout: 5_000 });
    await resumePractice();
    await arena(page).focus();
  };

  await applySetup('bandit', 'boxer', 'idle');
  expect(await hpNow(page, 'player')).toBe(240);
  await keyboardCan(page, 'p1');
  await page.clock.runFor(900);
  expect(await attr(page, 'player-action')).not.toBe('banditNineCan');
  expect(await attr(page, 'player-can-charge')).toBe('1');
  await expect(page.locator('#player-can-charge')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'can-free-practice-full-hp-denied.png') });

  // Active Free Practice CPU (`dummy: 'cpu'`) runs the named `bandit` policy with its visible one-can charge cue.
  // Free Practice restores vitals to full HP at every neutral exchange boundary (`FreePracticeTrainer`), so at
  // rest between exchanges Bandit sits at full HP and keeps his charge; fixed-step policy-start coverage for
  // active Free Practice CPU below half HP lives in `bandit-nine-can.test.ts` via `prepareFreePractice`.
  await applySetup('boxer', 'bandit', 'cpu');
  const seenActions = new Set<string>();
  for (let i = 0; i < 400; i++) {
    await page.clock.runFor(40);
    const wa = await attr(page, 'worker-action');
    if (wa) seenActions.add(wa);
  }
  expect(seenActions.size, `active Free Practice CPU runs named policy actions (${[...seenActions].join(',')})`).toBeGreaterThanOrEqual(1);
  await expect(page.locator('#worker-can-charge')).toBeVisible();
  expect(await attr(page, 'worker-can-charge')).toBe('1');
  await page.screenshot({ path: path.join(shots(), 'can-free-practice-cpu-active.png') });
  expect(errors).toEqual([]);
});

test('training moment export/import round-trips spent charge and pending heal to identical HP result on real UI (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'training moment file round-trip on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1440, height: 1200 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →', { timeout: 30_000 });
  await page.locator('#lineup-p1').selectOption('bandit');
  await page.locator('#lineup-p2').selectOption('worker');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await page.getByRole('checkbox', { name: 'ТРЕНИРОВКА', exact: true }).check();
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-training', 'true');
  await page.locator('#training-dummy').selectOption('cpu');
  await expect(page.locator('#training-dummy')).toHaveValue('cpu');
  await arena(page).focus();

  // Worker AI (dummy mode `cpu`) damages Bandit below max HP with real attacks; then switch dummy to idle.
  for (let i = 0; i < 1200 && (await hpNow(page, 'player')) >= 240; i++) await page.clock.runFor(50);
  expect(await hpNow(page, 'player')).toBeLessThan(240);
  await page.locator('#training-dummy').selectOption('idle');
  await expect(page.locator('#training-dummy')).toHaveValue('idle');
  await settleFree(page, 'player');

  await keyboardCan(page, 'p1');
  await actionBecomes(page, 'player', 'banditNineCan');
  // Advance into tear windup strictly before 0.58 s completion so heal is still pending.
  for (let i = 0; i < 100 && Number(await attr(page, 'player-action-time')) < 0.32; i++) await page.clock.runFor(16);
  expect(Number(await attr(page, 'player-action-time'))).toBeLessThan(0.55);

  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  const hpSaved = await hpNow(page, 'player');
  const timeSaved = await attr(page, 'player-action-time');
  const pendingSaved = await attr(page, 'player-can-pending');
  expect(pendingSaved).not.toBe('0');
  expect(Number(pendingSaved)).toBeGreaterThan(0);
  expect(await attr(page, 'player-can-charge')).toBe('0');
  expect(await attr(page, 'player-can-last-heal')).toBe('0');
  await page.screenshot({ path: path.join(shots(), 'can-training-frozen-before-completion.png') });

  const downloadPromise = page.waitForEvent('download');
  await page.locator('#training-export').click();
  const download = await downloadPromise, filePath = (await download.path())!;

  // Let uninterrupted control run complete and heal once; record final healed HP and can ledger.
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'false');
  await completeHealWitness(page, 'player', hpSaved);
  await actionClears(page, 'player');
  const controlFinalHp = await hpNow(page, 'player');
  expect(controlFinalHp).toBeGreaterThan(hpSaved);

  // Import the file into the finished session through the real file chooser UI: frozen pending heal restored.
  const chooser = page.waitForEvent('filechooser');
  await page.locator('#training-import').click();
  await (await chooser).setFiles(filePath);
  await expect(page.locator('#training-status')).toHaveText('Момент восстановлен из файла. Выполните шаг или пустите бой.', { timeout: 15_000 });
  await expect(arena(page)).toHaveAttribute('data-frozen', 'true');
  expect(await hpNow(page, 'player')).toBe(hpSaved);
  expect(await attr(page, 'player-action-time')).toBe(timeSaved);
  expect(await attr(page, 'player-can-pending')).toBe(pendingSaved);
  expect(await attr(page, 'player-can-charge')).toBe('0');
  expect(await attr(page, 'player-can-healed')).toBe('0');
  await page.screenshot({ path: path.join(shots(), 'can-training-imported-pending-heal.png') });

  // Run restored sequence unfrozen: identical HP result to the uninterrupted control run, paid once.
  await page.locator('#training-freeze').click();
  await expect(arena(page)).toHaveAttribute('data-frozen', 'false');
  await completeHealWitness(page, 'player', hpSaved);
  await actionClears(page, 'player');
  expect(await hpNow(page, 'player')).toBe(controlFinalHp);
  expect(await attr(page, 'player-can-charge')).toBe('0');
  await page.clock.runFor(800);
  expect(await hpNow(page, 'player')).toBe(controlFinalHp);
  expect(errors).toEqual([]);
});

test('Animation Viewer and pause guide list Red 9 can with honest staging and Forward → Back + Heavy command (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewer and guide checks on desktop');
  test.setTimeout(180_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'boxer' });
  await page.keyboard.press('Escape');
  await page.locator('#pause-guide').click();
  await page.locator('#guide-groups .guide-tab[data-group="punches"]').click();
  const row = page.locator('#guide-list .guide-item').filter({ hasText: 'Красная девятка' });
  await expect(row).toHaveCount(1);
  await expect(row).toContainText('K');
  await page.screenshot({ path: path.join(shots(), 'can-pause-guide-punches-1366x768-ru.png') });
  await page.keyboard.press('Escape');
  await page.clock.resume();

  const scrub = (step: number) => page.locator('#viewer-range').evaluate((range, value) => {
    const input = range as HTMLInputElement;
    input.value = String(value);
    input.dispatchEvent(new Event('input'));
  }, step);
  const frame = page.locator('#viewer-canvas');
  await page.goto(`${origin}/animations.html?char=bandit&id=banditNineCan&out=whiff&side=1`);
  await expect(frame).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(frame).toHaveAttribute('data-scene', 'bandit:banditNineCan:whiff');
  await expect(frame).toHaveAttribute('data-side', '1');
  const fit = page.locator('#viewer-fit');
  if (await fit.isVisible()) await fit.click();

  // Scrub through the three can cels and recovery: sprite strings name exact registered category and index.
  await scrub(Math.round(0.08 * 120));
  await expect(frame).toHaveAttribute('data-sprite', 'banditNineCan-0');
  await scrub(Math.round(0.36 * 120));
  await expect(frame).toHaveAttribute('data-sprite', 'banditNineCan-1');
  await scrub(Math.round(0.70 * 120));
  await expect(frame).toHaveAttribute('data-sprite', 'banditNineCan-2');
  await page.screenshot({ path: path.join(shots(), 'can-viewer-heal-side-1-1366x768-ru.png') });
  await scrub(Math.round(0.95 * 120));
  await expect(frame).toHaveAttribute('data-sprite', 'banditNineCan-3');

  // Switch real viewer side button (camera mirror) — scene stays listed and target takes zero damage.
  await page.locator('#viewer-side').click();
  await expect(frame).toHaveAttribute('data-side', '-1');
  await scrub(Math.round(0.36 * 120));
  await page.screenshot({ path: path.join(shots(), 'can-viewer-tear-side--1-1366x768-ru.png') });
  const total = Number(await frame.getAttribute('data-total'));
  await scrub(total - 2);
  expect(Number(await frame.getAttribute('data-target-hp'))).toBe(Number(await frame.getAttribute('data-target-max-hp')));

  const scenes = await page.locator('#viewer-scene option').evaluateAll(options =>
    options.map(option => (option as HTMLOptionElement).value));
  expect(scenes).toContain('banditNineCan');
  expect(scenes).not.toContain('banditNineCanLeft');
  expect(errors).toEqual([]);
});

test('EN charge cue label and six required viewports frame Red 9 can at game camera (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'multi-viewport framing on desktop');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await loadStand(page, { p1: 'bandit', p2: 'officer' }, { locale: 'en' });
  await expect(page.locator('#player-can-charge-label')).toHaveText('9 CAN');
  await expect(page.locator('#player-can-charge')).toBeVisible();
  for (let i = 0; i < 1200 && (await hpNow(page, 'player')) >= 240; i++) await page.clock.runFor(50);
  await settleFree(page, 'player');
  await keyboardCan(page, 'p1');
  await actionBecomes(page, 'player', 'banditNineCan');
  await expect(page.locator('#player-technique')).toContainText('RED 9 CAN');

  const viewports = [[320, 568], [390, 844], [844, 390], [768, 1024], [1366, 768], [1920, 1080]] as const;
  for (const [w, h] of viewports) {
    await page.setViewportSize({ width: w, height: h });
    await page.clock.runFor(30);
    await expect(arena(page)).toHaveAttribute('data-camera', 'on');
    const box = await arena(page).boundingBox();
    expect(box, `arena box at ${w}x${h}`).not.toBeNull();
    expect(box!.width).toBeLessThanOrEqual(w + 1);
    expect(box!.height).toBeLessThanOrEqual(h + 1);
    if ((w === 320 && h === 568) || (w === 844 && h === 390) || (w === 1920 && h === 1080)) {
      await page.screenshot({ path: path.join(shots(), `can-viewport-${w}x${h}-en.png`) });
    }
  }
  expect(errors).toEqual([]);
});

test('real Story finale host runs named CPU Red 9 can at mfc-manager-office and preserves win → epilogue (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'production Story route on desktop');
  await pinRoundSeed(page, 4); // Leave room to finish the fight after deliberately letting the boss heal.
  test.setTimeout(480_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
    localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage: 'bandit' }));
  });
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=1`);
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'bandit');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();

  await driveCpuCanStart(page);
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  expect(await attr(page, 'worker-can-charge')).toBe('0');
  await canSpriteShot(page, 'worker', ['banditNineCan:0', 'banditNineCanLeft:0'], 'can-story-cpu-draw-mfc-manager-office-game-camera-1366x768-ru.png');
  const hpAtStart = await hpNow(page, 'worker');
  await completeHealWitness(page, 'worker', hpAtStart, 'can-story-cpu-heal-mfc-manager-office-game-camera-1366x768-ru.png');
  expect(await hpNow(page, 'worker')).toBeGreaterThan(hpAtStart);

  await winBanditFight(page);
  await expect(arena(page)).toHaveAttribute('data-phase', 'win', { timeout: 60_000 });
  await expect(page.locator('#fight-continue')).toBeVisible();
  await page.screenshot({ path: path.join(shots(), 'can-story-win-1366x768-ru.png') });
  await page.locator('#fight-continue').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'cutscene');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'epilogue');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'epilogue');
  await page.screenshot({ path: path.join(shots(), 'can-story-epilogue-1366x768-ru.png') });
  expect(duration('epilogue')).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test('touch panel on mobile project runs real finger Forward → Back + Heavy to heal and enforces one can across orientation changes (#1130)', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch project and viewport evidence');
  test.setTimeout(300_000);
  const errors: string[] = []; page.on('pageerror', error => errors.push(error.message));
  await settings(page, { difficulty: 'warmup' });
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  await page.goto(`${origin}/fight.html`);
  await expect(page.locator('#start')).toHaveText('НАЧАТЬ БОЙ →');
  await page.locator('#lineup-p1').selectOption('bandit');
  await page.locator('#lineup-p2').selectOption('officer');
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await page.clock.pauseAt(new Date('2026-12-25T10:00:00Z'));
  await page.locator('#start').click();
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');

  const control = (inputName: string) => page.locator(`.touch-controls [data-input="${inputName}"]`);
  const cdp: CDPSession = await page.context().newCDPSession(page);
  const center = async (inputName: string, id: number): Promise<{ x: number; y: number; id: number }> => {
    const target = await control(inputName).boundingBox();
    expect(target, `${inputName} touch control has a box`).not.toBeNull();
    expect(target!.width, `${inputName} touch width >= 44 px`).toBeGreaterThanOrEqual(44);
    expect(target!.height, `${inputName} touch height >= 44 px`).toBeGreaterThanOrEqual(44);
    return { x: target!.x + target!.width / 2, y: target!.y + target!.height / 2, id };
  };
  const tap = async (inputName: string, id: number, ms = 40) => {
    const pt = await center(inputName, id);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [pt] });
    await page.clock.runFor(ms);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };

  // Officer AI deals real damage from afar (no keyboard used at all); cast immediately after reaction/stun clears
  // so the full 0.58 s sequence completes inside Warmup's post-hit recovery lull.
  for (let i = 0; i < 1200 && (await hpNow(page, 'player')) >= 240; i++) await page.clock.runFor(20);
  for (let i = 0; i < 150; i++) {
    if ((await attr(page, 'player-reaction')) === '' && (await attr(page, 'player-action')) === '' && Number(await attr(page, 'player-stun') || '0') <= 0) break;
    await page.clock.runFor(16);
  }
  const hpBefore = await hpNow(page, 'player');
  expect(hpBefore, 'Officer damaged Bandit below max HP').toBeLessThan(240);
  expect(hpBefore).toBeGreaterThan(0);

  const touchChord = async (idBase: number) => {
    const facing = Number(await arena(page).getAttribute('data-player-facing')) || 1;
    const fwdBtn = facing === 1 ? 'right' : 'left', backBtn = facing === 1 ? 'left' : 'right';
    await tap(fwdBtn, idBase, 36);
    await page.clock.runFor(20);
    await tap(backBtn, idBase + 1, 36);
    await page.clock.runFor(16);
    await tap('heavy', idBase + 2, 24);
  };

  await touchChord(10);
  await actionBecomes(page, 'player', 'banditNineCan');
  await canSpriteShot(page, 'player', 'banditNineCan:0', 'can-touch-draw-360x800-game-camera-ru.png');
  await completeHealWitness(page, 'player', hpBefore, 'can-touch-heal-360x800-game-camera-ru.png');
  expect(await attr(page, 'player-can-charge')).toBe('0');

  // Rotate already-open touch screen to 390x844: spent charge refuses second touch chord.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  for (let i = 0; i < 100 && (await attr(page, 'player-action')) !== ''; i++) await page.clock.runFor(30);
  for (let i = 0; i < 100 && (await attr(page, 'player-reaction')) !== ''; i++) await page.clock.runFor(30);
  await page.clock.runFor(150);
  const healedLedgerBefore = await attr(page, 'player-can-healed'), lastHealBefore = await attr(page, 'player-can-last-heal');
  await touchChord(40);
  for (let i = 0; i < 50; i++) {
    expect(await attr(page, 'player-action')).not.toBe('banditNineCan');
    await page.clock.runFor(20);
  }
  expect(await attr(page, 'player-can-charge')).toBe('0');
  expect(await attr(page, 'player-can-healed'), 'refused second touch chord pays no new heal').toBe(healedLedgerBefore);
  expect(await attr(page, 'player-can-last-heal')).toBe(lastHealBefore);
  await page.screenshot({ path: path.join(shots(), 'can-touch-spent-denied-390x844-ru.png') });

  await page.setViewportSize({ width: 844, height: 390 });
  await page.clock.runFor(200);
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  const box = await arena(page).boundingBox();
  expect(box!.width).toBeLessThanOrEqual(845);
  expect(box!.height).toBeLessThanOrEqual(391);
  await page.screenshot({ path: path.join(shots(), 'can-touch-844x390-landscape-ru.png') });
  expect(errors).toEqual([]);
});
