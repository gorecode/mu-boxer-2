import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { combatData } from '../src/fight/combat-data.ts';
import { LAST_DANCE_MAX_PULL } from '../src/fight/angelika-last-dance.ts';

/**
 * Public Two Players Last Dance loop anchored on the caught fighter's posed
 * leading ankle (#1197): real keyboard chord at game camera (`data-camera="on"`)
 * for Boxer in both seat assignments and for Bandit, loop centroid on the
 * rendered ankle and ring pixels painted around it through latch and tug,
 * detachment before landing, one 12 HP hit, zero-damage low block, whiff and
 * bounded same-side wall spacing.
 */
const origin = harness.previewBase;
const shots = path.resolve(process.cwd(), 'test-results/issue-1197');
mkdirSync(shots, { recursive: true });
test.use({ video: 'off' });

const KEY = 'angelikaLastDance';
const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const gap = async (page: Page): Promise<number> => Math.abs(Number(await attr(page, 'worker-x')) - Number(await attr(page, 'player-x')));

const P1_KEYS = { left: ['KeyA'], right: ['KeyD'], down: ['KeyS'], up: ['KeyW'], light: ['KeyJ'], heavy: ['KeyK'], leadKick: ['KeyN'], rearKick: ['KeyM'], block: ['KeyL'], jump: ['KeyI'] };
const P2_KEYS = { left: ['ArrowLeft'], right: ['ArrowRight'], down: ['ArrowDown'], up: ['ArrowUp'], light: ['Digit1'], heavy: ['Digit2'], leadKick: ['Digit3'], rearKick: ['Digit4'], block: ['Digit5'], jump: ['Digit6'] };

interface LoopSample {
  drawn: boolean;
  loopX: number | null;
  loopY: number | null;
  ankleX: number | null;
  ankleY: number | null;
  ankleHeight: number;
  ringBandDark: number | null;
}

const loopSample = (page: Page): Promise<LoopSample> => page.evaluate(() => {
  const el = document.querySelector('#arena') as HTMLCanvasElement | null;
  const d = el?.dataset ?? {};
  const has = typeof d.lastDanceLoopX === 'string' && d.lastDanceLoopX !== '';
  const ax = has ? Number(d.lastDanceAnkleX) : null, ay = has ? Number(d.lastDanceAnkleY) : null;
  const lx = has ? Number(d.lastDanceLoopX) : null, ly = has ? Number(d.lastDanceLoopY) : null;
  let ringBandDark: number | null = null;
  if (el && has && ax !== null && ay !== null) {
    const c = el.getContext('2d')!;
    const factor = (el.width / 1600) * Number(d.cameraScale);
    const px = Math.round((ax - Number(d.cameraLeft)) * factor), py = Math.round((ay - Number(d.cameraTop)) * factor);
    const r = Math.ceil(40 * factor);
    const img = c.getImageData(px - r, py - r, r * 2, r * 2).data;
    let count = 0;
    for (let y = 0; y < r * 2; y++) {
      for (let x = 0; x < r * 2; x++) {
        const dx = (x - r) / factor, dy = (y - r) / factor;
        const e = (dx * dx) / (26 * 26) + (dy * dy) / (14 * 14);
        if (e < 0.25 || e > 1.5) continue;
        const i = (y * r * 2 + x) * 4;
        if (Math.abs(img[i] - 42) < 20 && Math.abs(img[i + 1] - 27) < 20 && Math.abs(img[i + 2] - 21) < 20) count++;
      }
    }
    ringBandDark = count;
  }
  return {
    drawn: has, loopX: lx, loopY: ly, ankleX: ax, ankleY: ay,
    ankleHeight: Number(d.lastDanceAnkleHeight ?? 0), ringBandDark,
  };
});

async function hpNow(page: Page, seat: 'player' | 'worker'): Promise<number> {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  const hpText = page.locator(`#${seat}-hp`);
  if ((await hpText.count()) > 0) return Number((await hpText.innerText()).split('/')[0]!.trim());
  throw new Error(`no HP readout for ${seat}`);
}

async function settings(page: Page): Promise<void> {
  await page.addInitScript(({ p1, p2 }) => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
      controls: { keyboard: { p1, p2 } },
    }));
  }, { p1: P1_KEYS, p2: P2_KEYS });
  await page.addInitScript(() => {
    const real = Math.random.bind(Math);
    Math.random = () => ((new Error().stack ?? '').includes('roundSeed') ? 1 / 4294967296 : real());
  });
}

async function openVersusTwoHuman(page: Page, p1Char: string, p2Char: string): Promise<void> {
  await page.goto(`${origin}/game.html?lang=ru`);
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 60_000);
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await page.locator('#versus-mode-two').click();
  await page.locator('#versus-seat-p1').click();
  await page.locator(`#versus-card-${p1Char}`).click();
  await page.locator('#versus-ready-p1').click();
  await page.locator('#versus-seat-p2').click();
  await page.locator(`#versus-card-${p2Char}`).click();
  await page.locator('#versus-ready-p2').click();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  for (let i = 0; i < 300; i++) {
    if ((await attr(page, 'loaded')) === 'true' && (await attr(page, 'phase')) === 'fighting') break;
    await page.clock.runFor(100);
  }
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(arena(page)).toHaveAttribute('data-camera', 'on');
  await arena(page).focus();
}

async function positionAtGap(page: Page, target: number, who: 'p1' | 'p2' = 'p1', tolerance = 12): Promise<void> {
  const meSlot = who === 'p1' ? 'player' : 'worker', otherSlot = who === 'p1' ? 'worker' : 'player';
  const rightKey = who === 'p1' ? 'KeyD' : 'ArrowRight', leftKey = who === 'p1' ? 'KeyA' : 'ArrowLeft';
  for (let i = 0; i < 420; i++) {
    const meX = Number(await attr(page, `${meSlot}-x`)), otherX = Number(await attr(page, `${otherSlot}-x`));
    const g = Math.abs(otherX - meX);
    if (Math.abs(g - target) <= tolerance) {
      await page.clock.runFor(100);
      if (Math.abs((await gap(page)) - target) <= tolerance + 10) return;
      continue;
    }
    const moveRight = g > target ? otherX > meX : otherX < meX;
    const key = moveRight ? rightKey : leftKey;
    await page.keyboard.down(key);
    await page.clock.runFor(20);
    await page.keyboard.up(key);
    await page.clock.runFor(32);
  }
  await page.clock.runFor(200);
}

async function waitFightersIdle(page: Page): Promise<void> {
  for (let i = 0; i < 300; i++) {
    const busy = (await attr(page, 'player-action')) !== '' || (await attr(page, 'worker-action')) !== ''
      || (await attr(page, 'player-reaction')) !== '' || (await attr(page, 'worker-reaction')) !== '';
    if (!busy) { await page.clock.runFor(120); return; }
    await page.clock.runFor(40);
  }
  throw new Error('fighters did not return to idle');
}

async function chord(page: Page, keys: { down: string; back: string; heavy: string }): Promise<void> {
  await page.keyboard.down(keys.down);
  await page.clock.runFor(48);
  await page.keyboard.up(keys.down);
  await page.clock.runFor(40);
  await page.keyboard.down(keys.back);
  await page.clock.runFor(48);
  await page.keyboard.down(keys.heavy);
  await page.clock.runFor(30);
  await page.keyboard.up(keys.heavy);
  await page.clock.runFor(24);
  await page.keyboard.up(keys.back);
}

async function actionBecomes(page: Page, slot: 'player' | 'worker', value: string): Promise<void> {
  for (let i = 0; i < 160; i++) {
    if ((await attr(page, `${slot}-action`)) === value) return;
    await page.clock.runFor(16);
  }
  expect(await attr(page, `${slot}-action`)).toBe(value);
}

async function actionClears(page: Page, slot: 'player' | 'worker'): Promise<void> {
  for (let i = 0; i < 400 && (await attr(page, `${slot}-action`)) !== ''; i++) await page.clock.runFor(16);
  expect(await attr(page, `${slot}-action`)).toBe('');
}

test('public two-human Versus: loop wraps posed leading ankle through latch and tug, detaches before landing and deals one 12 HP hit (#1197)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'keyboard game-camera flow on desktop');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  const scenarios = [
    { name: 'p1-boxer', p1: 'angelika', p2: 'boxer', who: 'p1' as const, caster: 'player' as const, victim: 'worker' as const, keys: { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' } },
    { name: 'p2-boxer', p1: 'boxer', p2: 'angelika', who: 'p2' as const, caster: 'worker' as const, victim: 'player' as const, keys: { down: 'ArrowDown', back: 'ArrowRight', heavy: 'Digit2' } },
    { name: 'p1-bandit', p1: 'angelika', p2: 'bandit', who: 'p1' as const, caster: 'player' as const, victim: 'worker' as const, keys: { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' } },
  ];

  for (const sc of scenarios) {
    await openVersusTwoHuman(page, sc.p1, sc.p2);
    await positionAtGap(page, 395, sc.who, 12);
    await waitFightersIdle(page);
    const hpBefore = await hpNow(page, sc.victim);
    await chord(page, sc.keys);
    await actionBecomes(page, sc.caster, KEY);

    const samples: Array<{ stage: string; s: LoopSample }> = [];
    for (let i = 0; i < 300; i++) {
      const stage = await attr(page, 'last-dance-stage');
      const s = await loopSample(page);
      if ((stage === 'latched' || stage === 'tugging') && s.drawn) samples.push({ stage, s });
      if (stage === 'released') break;
      await page.clock.runFor(8);
    }
    expect(samples.length, `${sc.name}: sampled attached latch/tug frames`).toBeGreaterThan(5);
    for (const [i, row] of samples.entries()) {
      const s = row.s;
      expect(s.loopX, `${sc.name} #${i} loopX present`).not.toBeNull();
      expect(s.ankleX, `${sc.name} #${i} ankleX present`).not.toBeNull();
      expect(Math.hypot(s.loopX! - s.ankleX!, s.loopY! - s.ankleY!), `${sc.name} #${i} loop centre on rendered posed ankle`).toBeLessThan(0.05);
      // Stored ankle height drives the rendered attachment height above the arena floor (ground = 820).
      expect(Math.abs(s.ankleHeight - (combatData.arena.ground - s.ankleY!)), `${sc.name} #${i} stored ankleHeight matches attachment height`).toBeLessThan(0.1);
    }
    const latchSample = samples[0]!.s;
    expect(latchSample.ringBandDark, `${sc.name}: loop stroke pixels painted around ankle on canvas`).toBeGreaterThan(100);

    const firstTug = samples.find(r => r.stage === 'tugging')?.s;
    const lastAttached = samples.at(-1)!.s;
    if (firstTug) {
      const pullOfLoop = (firstTug.loopX! - lastAttached.loopX!) * (Number(await attr(page, `${sc.caster}-facing`)));
      expect(pullOfLoop, `${sc.name}: loop follows ankle through the pull toward Angelika`).toBeGreaterThan(60);
    }

    // Released stage: loop no longer drawn before landing while the link still clears.
    await page.screenshot({ path: path.join(shots, `after-${sc.name}-release-1366x768-ru.png`) });
    expect(await attr(page, 'last-dance-stage')).toBe('released');
    expect((await loopSample(page)).drawn, `${sc.name}: loop detached at release`).toBe(false);
    const victimYAfterRelease = Number(await attr(page, `${sc.victim}-y`));
    expect(victimYAfterRelease, `${sc.name}: release happens before landing`).toBeLessThan(2);

    for (let i = 0; i < 300 && (await attr(page, `${sc.victim}-reaction`)) !== 'down'; i++) {
      expect((await loopSample(page)).drawn).toBe(false);
      await page.clock.runFor(8);
    }
    expect(await attr(page, `${sc.victim}-reaction`)).toBe('down');
    expect((await loopSample(page)).drawn).toBe(false);
    await actionClears(page, sc.caster);
    await page.clock.runFor(1200);
    expect(hpBefore - await hpNow(page, sc.victim), `${sc.name}: exactly one 12 HP hit`).toBe(12);
  }
  expect(errors).toEqual([]);
});

test('public two-human Versus: zero-damage low block, whiff and bounded same-side wall spacing (#1197)', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'Versus defensive and wall checks on desktop');
  test.setTimeout(300_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-26T09:00:00Z') });

  // Zero-damage low block: low guard never latches, never draws loop and loses no HP.
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 380, 'p1', 12);
  await waitFightersIdle(page);
  await page.keyboard.down('ArrowDown');
  await page.keyboard.down('Digit5');
  await page.clock.runFor(80);
  const lowHp = await hpNow(page, 'worker');
  await chord(page, { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' });
  await actionBecomes(page, 'player', KEY);
  let sawBlockBeat = false;
  for (let i = 0; i < 300 && (await attr(page, 'player-action')) !== ''; i++) {
    expect(await attr(page, 'last-dance')).toBe('');
    expect((await loopSample(page)).drawn).toBe(false);
    if ((await attr(page, 'player-cel')) === 'active' && (await attr(page, 'worker-blocking')) === 'true') sawBlockBeat = true;
    await page.clock.runFor(16);
  }
  expect(sawBlockBeat, 'low guard meets the active low cast').toBe(true);
  await page.keyboard.up('Digit5');
  await page.keyboard.up('ArrowDown');
  expect(await hpNow(page, 'worker')).toBe(lowHp);
  await page.clock.runFor(600);

  // Whiff beyond the ankle corridor: no latch, no loop, no damage, clean recovery.
  await openVersusTwoHuman(page, 'angelika', 'boxer');
  await positionAtGap(page, 610, 'p1', 18);
  await waitFightersIdle(page);
  const whiffHp = await hpNow(page, 'worker');
  await chord(page, { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' });
  await actionBecomes(page, 'player', KEY);
  for (let i = 0; i < 400 && (await attr(page, 'player-action')) !== ''; i++) {
    expect(await attr(page, 'last-dance')).toBe('');
    expect((await loopSample(page)).drawn).toBe(false);
    await page.clock.runFor(16);
  }
  expect(await attr(page, 'player-action')).toBe('');
  expect(await hpNow(page, 'worker')).toBe(whiffHp);

  // Bounded same-side wall spacing at left and right walls, with loop on the posed ankle at the wall.
  for (const side of ['left', 'right'] as const) {
    await openVersusTwoHuman(page, 'angelika', 'boxer');
    const walkKey = side === 'left' ? 'KeyA' : 'ArrowRight';
    const watchSlot = side === 'left' ? 'player' : 'worker';
    for (let i = 0; i < 120; i++) {
      const before = Number(await attr(page, `${watchSlot}-x`));
      await page.keyboard.down(walkKey);
      await page.clock.runFor(100);
      await page.keyboard.up(walkKey);
      await page.clock.runFor(30);
      const after = Number(await attr(page, `${watchSlot}-x`));
      const limit = side === 'left' ? 232 : 1368;
      if (side === 'left' ? after <= limit : after >= limit) break;
      if (Math.abs(after - before) < 0.05 && i > 5) break;
    }
    await waitFightersIdle(page);
    await positionAtGap(page, 395, side === 'left' ? 'p2' : 'p1', 12);
    await waitFightersIdle(page);
    const hpBefore = await hpNow(page, 'worker');
    const casterX = Number(await attr(page, 'player-x'));
    const sideSign = Math.sign(Number(await attr(page, 'worker-x')) - casterX);
    await chord(page, { down: 'KeyS', back: 'KeyA', heavy: 'KeyK' });
    await actionBecomes(page, 'player', KEY);
    const latchVictimX = Number(await attr(page, 'worker-x'));
    let sawAttachedAtWall = false;
    for (let i = 0; i < 300; i++) {
      const stage = await attr(page, 'last-dance-stage');
      if (stage === 'released') break;
      if (stage === 'latched' || stage === 'tugging') {
        const s = await loopSample(page);
        if (s.drawn) {
          sawAttachedAtWall = true;
          expect(Math.hypot(s.loopX! - s.ankleX!, s.loopY! - s.ankleY!), `${side} wall loop on ankle`).toBeLessThan(0.05);
        }
      }
      const wx = Number(await attr(page, 'worker-x')), ax = Number(await attr(page, 'player-x'));
      expect(wx, `${side} wall never leaves arena bounds`).toBeGreaterThanOrEqual(combatData.arena.minX - 1);
      expect(wx, `${side} wall never leaves arena bounds (max)`).toBeLessThanOrEqual(combatData.arena.maxX + 1);
      expect(Math.sign(wx - ax), `${side} wall victim stays on the same side`).toBe(sideSign);
      expect(Math.abs(wx - latchVictimX), `${side} wall pull stays within LAST_DANCE_MAX_PULL`).toBeLessThanOrEqual(LAST_DANCE_MAX_PULL + 1);
      await page.clock.runFor(8);
    }
    expect(sawAttachedAtWall, `${side} wall showed attached loop`).toBe(true);
    await actionClears(page, 'player');
    for (let i = 0; i < 200 && !((await attr(page, 'worker-reaction')) === 'down' && Number(await attr(page, 'worker-y')) === 0); i++) {
      const wx = Number(await attr(page, 'worker-x')), ax = Number(await attr(page, 'player-x'));
      expect(Math.sign(wx - ax), `${side} wall landing stays on same side`).toBe(sideSign);
      await page.clock.runFor(20);
    }
    expect(hpBefore - await hpNow(page, 'worker'), `${side} wall one 12 HP tug`).toBe(12);
  }
  expect(errors).toEqual([]);
});
