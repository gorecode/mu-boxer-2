import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { skipIntro } from './cutscene-input.ts';
import { duration } from './gamepad-helpers.ts';

/**
 * Shared browser helpers for the Bandit finale (#1131) verification specs.
 * Real keyboard controller input and public DOM data attributes only; fake
 * clock epochs advance monotonically so Story retries and route changes never
 * attempt to fast-forward the fake clock to the past.
 */

export const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['Space'], dodge: ['KeyU'] };
export const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], block: ['Digit5'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'], jump: ['Digit6'], dodge: ['Digit7'] };

export const origin = harness.previewBase;
export const EIGHT_SPECIALS = [
  'banditBellyShove', 'banditSideThrow', 'banditHeadlong', 'banditGroundWave',
  'banditSkyBelly', 'banditTumble', 'banditFloorTile', 'banditNineCan',
] as const;
export type SpecialKind = (typeof EIGHT_SPECIALS)[number];

const clockPages = new WeakSet<Page>();
const clockEpoch = new WeakMap<Page, number>();

export async function pauseClockAt(page: Page): Promise<void> {
  const base = new Date('2026-12-25T12:00:00Z').getTime();
  const prev = clockEpoch.get(page) ?? base - 3_600_000;
  const next = Math.max(prev + 3_600_000, base);
  clockEpoch.set(page, next);
  await page.clock.pauseAt(new Date(next));
}

export async function installClockOnce(page: Page): Promise<void> {
  if (clockPages.has(page)) return;
  await page.clock.install({ time: new Date('2026-12-25T09:00:00Z') });
  clockPages.add(page);
}

export function evidenceDir(info: TestInfo, slug: string): string {
  const base = process.env.BANDIT_FINALE_EVIDENCE_DIR;
  const dir = base ? path.resolve(base) : path.join(info.outputDir, slug);
  mkdirSync(dir, { recursive: true });
  return dir;
}

export async function saveShot(page: Page, dir: string, name: string): Promise<string> {
  const file = `${name}.jpg`;
  await page.screenshot({ path: path.join(dir, file), type: 'jpeg', quality: 85 });
  return file;
}

export async function seedSettings(page: Page, options: { stage?: 'bandit'; difficulty: 'warmup' | 'street'; locale?: 'ru' | 'en'; seed?: number }): Promise<void> {
  const locale = options.locale ?? 'ru';
  const seed = options.seed ?? 20261225;
  await page.addInitScript(({ difficulty, locale, stage, seed, p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale, difficulty, soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
    if (stage) localStorage.setItem('mu-boxer.campaign', JSON.stringify({ version: 1, stage }));
    // Deterministic varying host round seeds across reloads in the same tab via sessionStorage attempt counter.
    const n = Number(sessionStorage.getItem('__banditFinaleAttempt') || '0');
    sessionStorage.setItem('__banditFinaleAttempt', String(n + 1));
    let s = (seed + n * 7919) >>> 0;
    Math.random = () => {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }, { difficulty: options.difficulty, locale, stage: options.stage ?? null, seed, p1: P1_KEYS, p2: P2_KEYS });
}

export const arena = (page: Page) => page.locator('#arena');
export const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';

export async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 150 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

export interface Diag {
  phase: string; t: number; px: number; py: number; pf: number; wx: number; wy: number; wf: number;
  pAct: string; wAct: string; wActTime: number; pRe: string; wRe: string; pBlock: string; wBlock: string;
  pCel: string; wCel: string; pHp: number; wHp: number;
  skyLanding: string; transfer: string; waveOutcome: string; waves: string; tileOutcome: string; tiles: string;
  throwLive: string; throwReleased: string; throwResp: number; tumbleResp: number; waveResp: number; tileResp: number;
  specialResp: number; specialUses: string; canCharge: string; canHealed: string; canLastHeal: string; canPending: string; canSprite: string;
}

export async function diag(page: Page): Promise<Diag> {
  return arena(page).evaluate(el => {
    const g = (k: string): string => el.getAttribute(k) ?? '';
    const hp = (id: string): number => Number(document.getElementById(`${id}-health`)?.getAttribute('aria-valuenow') ?? '0');
    return {
      phase: g('data-phase'), t: Number(g('data-time') || '0'),
      px: Number(g('data-player-x')), py: Number(g('data-player-y')), pf: Number(g('data-player-facing') || '1'),
      wx: Number(g('data-worker-x')), wy: Number(g('data-worker-y')), wf: Number(g('data-worker-facing') || '-1'),
      pAct: g('data-player-action'), wAct: g('data-worker-action'), wActTime: Number(g('data-worker-action-time') || '0'),
      pRe: g('data-player-reaction'), wRe: g('data-worker-reaction'), pBlock: g('data-player-block'), wBlock: g('data-worker-block'),
      pCel: g('data-player-cel'), wCel: g('data-worker-cel'), pHp: hp('player'), wHp: hp('worker'),
      skyLanding: g('data-worker-sky-landing'), transfer: g('data-transfer'),
      waveOutcome: g('data-bandit-wave-outcome'), waves: g('data-bandit-waves'),
      tileOutcome: g('data-bandit-tile-outcome'), tiles: g('data-bandit-tiles'),
      throwLive: g('data-side-throw'), throwReleased: g('data-side-throw-released'),
      throwResp: Number(g('data-worker-side-throw-response') || '0'), tumbleResp: Number(g('data-worker-tumble-response') || '0'),
      waveResp: Number(g('data-worker-bandit-wave-response') || '0'), tileResp: Number(g('data-worker-bandit-tile-response') || '0'),
      specialResp: Number(g('data-worker-bandit-special-response') || '0'), specialUses: g('data-worker-bandit-special-uses'),
      canCharge: g('data-worker-can-charge'), canHealed: g('data-worker-can-healed'),
      canLastHeal: g('data-worker-can-last-heal'), canPending: g('data-worker-can-pending'), canSprite: g('data-worker-can-sprite') };
  });
}

export function keyDriver(page: Page) {
  const held = new Set<string>();
  const apply = async (next: ReadonlySet<string>): Promise<void> => {
    for (const k of [...held]) if (!next.has(k)) { await page.keyboard.up(k); held.delete(k); }
    for (const k of next) if (!held.has(k)) { await page.keyboard.down(k); held.add(k); }
  };
  return {
    apply,
    releaseAll: async () => {
      await apply(new Set<string>());
      // Also release tap keys managed outside driver state.
      for (const k of ['KeyJ', 'KeyK', 'KeyN', 'KeyM', 'KeyL', 'KeyU', 'Space']) {
        try { await page.keyboard.up(k); } catch { /* already up */ }
      }
      held.clear();
    } };
}

export async function openStoryFight(page: Page, difficulty: 'warmup' | 'street', options: { fullCutscene?: boolean; focusFight?: boolean } = {}): Promise<void> {
  await installClockOnce(page);
  await page.goto(`${origin}/game.html?renderScale=1`);
  await pauseClockAt(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'menu');
  await expect(page.locator('#continue')).toBeVisible();
  await page.locator('#continue').click();
  await expect(page.locator('#game-scene')).toHaveAttribute('data-scene', 'bandit');
  await expect(page.locator('#game-scene')).toHaveAttribute('data-load', 'ready');
  if (options.fullCutscene) await page.clock.runFor(duration('bandit') + 500);
  else await skipIntro(page);
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'fight');
  await expect(page.locator('body')).toHaveAttribute('data-stage', 'bandit');
  await expect(page.locator('body')).toHaveAttribute('data-arena', 'mfc-manager-office');
  await expect(page.locator('#game-fight')).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-arena', 'mfc-manager-office', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-opponent-character', 'bandit');
  await expect(arena(page)).toHaveAttribute('data-difficulty', difficulty);
  await expect(arena(page)).toHaveAttribute('data-loaded', 'true', { timeout: 30_000 });
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await waitPhase(page, 'fighting');
  await arena(page).focus();
}

/** Position human P1 near a target horizontal gap with real keys (for human chord setups on Versus/stand). */
export async function positionHumanGap(page: Page, target: number, meSlot: 'player' | 'worker' = 'player', tolerance = 14): Promise<number> {
  const otherSlot = meSlot === 'player' ? 'worker' : 'player';
  const rightKey = meSlot === 'player' ? 'KeyD' : 'ArrowRight', leftKey = meSlot === 'player' ? 'KeyA' : 'ArrowLeft';
  const readPair = (): Promise<{ meX: number; otherX: number }> => arena(page).evaluate((el, slots) => {
    const [m, o] = slots as [string, string];
    return { meX: Number(el.getAttribute(`data-${m}-x`)), otherX: Number(el.getAttribute(`data-${o}-x`)) };
  }, [meSlot, otherSlot]);
  for (let i = 0; i < 110; i++) {
    const { meX, otherX } = await readPair();
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(100);
      const { meX: mx2, otherX: ox2 } = await readPair();
      const settled = Math.abs(ox2 - mx2);
      if (Math.abs(settled - target) <= tolerance + 10) return settled;
      continue;
    }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(26);
    await page.keyboard.up(key);
    await page.clock.runFor(36);
  }
  const { meX, otherX } = await readPair();
  return Math.abs(otherX - meX);
}
/** Proven real-keyboard chord timings per move (same steps as per-move browser specs), both seats and facings. */
export async function keyboardSpecialChord(page: Page, kind: SpecialKind, seat: 'p1' | 'p2'): Promise<void> {
  const meSeat = seat === 'p1' ? 'player' : 'worker', otherSeat = seat === 'p1' ? 'worker' : 'player';
  const rawFacing = await arena(page).getAttribute(`data-${meSeat}-facing`);
  const facing = rawFacing !== null && rawFacing !== '' ? Number(rawFacing)
    : (Number(await attr(page, `${otherSeat}-x`)) >= Number(await attr(page, `${meSeat}-x`)) ? 1 : -1);
  const fwdKey = seat === 'p1' ? (facing === 1 ? 'KeyD' : 'KeyA') : (facing === 1 ? 'ArrowRight' : 'ArrowLeft');
  const backKey = seat === 'p1' ? (facing === 1 ? 'KeyA' : 'KeyD') : (facing === 1 ? 'ArrowLeft' : 'ArrowRight');
  const lightKey = seat === 'p1' ? 'KeyJ' : 'Digit1';
  const heavyKey = seat === 'p1' ? 'KeyK' : 'Digit2';
  const leadKick = seat === 'p1' ? 'KeyN' : 'Digit3';
  const rearKick = seat === 'p1' ? 'KeyM' : 'Digit4';
  switch (kind) {
    case 'banditBellyShove':
      await page.keyboard.down(backKey); await page.clock.runFor(40); await page.keyboard.up(backKey); await page.clock.runFor(40);
      await page.keyboard.down(fwdKey); await page.clock.runFor(40); await page.keyboard.up(fwdKey); await page.clock.runFor(30);
      await page.keyboard.down(lightKey); await page.clock.runFor(30); await page.keyboard.up(lightKey);
      return;
    case 'banditSideThrow':
      await page.keyboard.down(fwdKey); await page.clock.runFor(36); await page.keyboard.up(fwdKey); await page.clock.runFor(36);
      await page.keyboard.down(backKey); await page.clock.runFor(30);
      await page.keyboard.down(lightKey); await page.clock.runFor(28); await page.keyboard.up(lightKey); await page.keyboard.up(backKey);
      return;
    case 'banditHeadlong':
      await page.keyboard.down(fwdKey); await page.clock.runFor(40); await page.keyboard.up(fwdKey); await page.clock.runFor(40);
      await page.keyboard.down(fwdKey); await page.clock.runFor(40); await page.keyboard.up(fwdKey); await page.clock.runFor(30);
      await page.keyboard.down(heavyKey); await page.clock.runFor(30); await page.keyboard.up(heavyKey);
      return;
    case 'banditGroundWave':
      await page.keyboard.down(backKey); await page.clock.runFor(36); await page.keyboard.up(backKey); await page.clock.runFor(36);
      await page.keyboard.down(fwdKey); await page.clock.runFor(36); await page.keyboard.up(fwdKey); await page.clock.runFor(28);
      await page.keyboard.down(heavyKey); await page.clock.runFor(28); await page.keyboard.up(heavyKey);
      return;
    case 'banditSkyBelly':
      await page.keyboard.down(fwdKey); await page.clock.runFor(36); await page.keyboard.up(fwdKey); await page.clock.runFor(36);
      await page.keyboard.down(backKey); await page.clock.runFor(36); await page.keyboard.up(backKey); await page.clock.runFor(24);
      await page.keyboard.down(rearKick); await page.clock.runFor(28); await page.keyboard.up(rearKick);
      return;
    case 'banditTumble':
      await page.keyboard.down(fwdKey); await page.clock.runFor(36); await page.keyboard.up(fwdKey); await page.clock.runFor(36);
      await page.keyboard.down(fwdKey); await page.clock.runFor(24); await page.keyboard.up(fwdKey);
      await page.keyboard.down(leadKick); await page.clock.runFor(28); await page.keyboard.up(leadKick);
      return;
    case 'banditFloorTile':
      await page.keyboard.down(backKey); await page.clock.runFor(36); await page.keyboard.up(backKey); await page.clock.runFor(36);
      await page.keyboard.down(fwdKey); await page.clock.runFor(36); await page.keyboard.up(fwdKey); await page.clock.runFor(28);
      await page.keyboard.down(rearKick); await page.clock.runFor(28); await page.keyboard.up(rearKick);
      return;
    case 'banditNineCan':
      await page.keyboard.down(fwdKey); await page.clock.runFor(40); await page.keyboard.up(fwdKey); await page.clock.runFor(30);
      await page.keyboard.down(backKey); await page.clock.runFor(40); await page.keyboard.up(backKey); await page.clock.runFor(20);
      await page.keyboard.down(heavyKey); await page.clock.runFor(30); await page.keyboard.up(heavyKey);
      return;
  }
}

export async function openVersusHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await installClockOnce(page);
  await page.goto(`${origin}/game.html?lang=ru`);
  await pauseClockAt(page);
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
  for (let i = 0; i < 200 && ((await attr(page, 'loaded')) !== 'true' || (await attr(page, 'phase')) !== 'fighting'); i++) await page.clock.runFor(100);
  await waitPhase(page, 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

export async function actionBecomes(page: Page, slot: 'player' | 'worker', value: string): Promise<boolean> {
  for (let i = 0; i < 100; i++) {
    if ((await attr(page, `${slot}-action`)) === value) return true;
    await page.clock.runFor(12);
  }
  return (await attr(page, `${slot}-action`)) === value;
}

export async function actionClears(page: Page, slot: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 80 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(40);
  await expect(arena(page)).toHaveAttribute(`data-${slot}-action`, '');
}

export async function settleBoth(page: Page): Promise<void> {
  for (let i = 0; i < 100; i++) {
    const d = await diag(page);
    if (d.phase !== 'fighting') break;
    if (d.pAct === '' && d.wAct === '' && d.pRe === '' && d.wRe === '' && d.py === 0 && d.wy === 0 && d.transfer === '') break;
    await page.clock.runFor(120);
  }
  await page.clock.runFor(200);
}

export async function hpBar(page: Page, id: 'player' | 'worker'): Promise<number> {
  return Number((await page.locator(`#${id}-health`).getAttribute('aria-valuenow')) ?? '0');
}


export type KeyDriver = ReturnType<typeof keyDriver>;
