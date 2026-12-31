import path from 'node:path';
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { harness } from '../browser-harness.ts';
import { verificationDirectory } from './verification-frames.ts';

/**
 * Issue #1212: the public Against CPU selector allows the CPU on either seat,
 * keeping P2 as the default. With CPU Angelika on P1, the human P2 owns the
 * real input device and the CPU owns none; choosing, cancelling and rematching
 * keep that seating and the production Angelika policy starts Starlight.
 */
const origin = harness.previewBase;
const shots = () => verificationDirectory(test.info(), 'issue-1212');
const KEY = 'angelikaStarlight';

async function settings(page: Page): Promise<void> {
  await page.addInitScript(() => {
    localStorage.setItem('mu-boxer.settings', JSON.stringify({
      version: 1, locale: 'ru', difficulty: 'street', soundEnabled: false,
      dev: { showHitboxes: false, combatCameraEnabled: true },
    }));
  });
}

/** Pins the host's per-round boundary seed draw (`roundSeed`) to the value. */
function pinRoundSeed(page: Page, seed = 4): Promise<void> {
  return page.addInitScript(seedValue => {
    const real = Math.random.bind(Math);
    Math.random = () => {
      if ((new Error().stack ?? '').includes('roundSeed')) return seedValue / 4294967296;
      return real();
    };
  }, seed).then(() => undefined);
}

const arena = (page: Page) => page.locator('#arena');
const attr = async (page: Page, key: string): Promise<string> => (await arena(page).getAttribute(`data-${key}`)) ?? '';
const num = async (page: Page, key: string): Promise<number> => Number(await attr(page, key));
const gap = async (page: Page): Promise<number> => Math.abs((await num(page, 'worker-x')) - (await num(page, 'player-x')));
const hpNow = async (page: Page, seat: 'player' | 'worker'): Promise<number> => {
  const bar = await page.locator(`#${seat}-health`).getAttribute('aria-valuenow');
  if (bar !== null && bar !== '') return Number(bar);
  throw new Error(`no HP readout for ${seat}`);
};

interface HeldKeys { held: Set<string> }
async function setHeld(page: Page, state: HeldKeys, wanted: readonly string[]): Promise<void> {
  for (const key of [...state.held]) if (!wanted.includes(key)) { await page.keyboard.up(key); state.held.delete(key); }
  for (const key of wanted) if (!state.held.has(key)) { await page.keyboard.down(key); state.held.add(key); }
}

async function waitPhase(page: Page, phase: string): Promise<void> {
  for (let i = 0; i < 240 && (await attr(page, 'phase')) !== phase; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', phase);
}

async function toFighting(page: Page): Promise<void> {
  const host = page.locator('.versus-fight');
  for (let i = 0; i < 240 && (await attr(page, 'phase')) === 'menu'; i++) await page.clock.runFor(100);
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
  for (let i = 0; i < 100 && (await attr(page, 'phase')) === 'countdown'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-phase', 'fighting');
  await expect(host).toHaveAttribute('data-versus-phase', 'round');
}

async function spendRound(page: Page): Promise<void> {
  for (let i = 0; i < 900 && (await attr(page, 'phase')) === 'fighting'; i++) await page.clock.runFor(250);
}

async function toResult(page: Page): Promise<void> {
  const host = page.locator('.versus-fight');
  for (let i = 0; i < 1200 && (await host.getAttribute('data-versus-phase')) !== 'result'; i++) await page.clock.runFor(250);
  await expect(host).toHaveAttribute('data-versus-phase', 'result');
  await expect(page.locator('#versus-result')).toBeVisible();
}

async function shotWhen(page: Page, predicate: () => Promise<boolean>, file: string, maxSteps = 800): Promise<void> {
  for (let i = 0; i < maxSteps; i++) {
    if (await predicate()) {
      await page.screenshot({ path: path.join(shots(), file) });
      return;
    }
    await page.clock.runFor(4);
  }
  throw new Error(`condition for screenshot ${file} never held`);
}

/**
 * Drives the production Angelika CPU on P1 with real P2 keyboard only: waits
 * while she closes to the outer band, walks the human P2 Boxer into the measured
 * outer band, then whiffs a neutral Heavy (Digit2) so the spent strike opens her
 * recovery window. The policy itself selects Starlight Entrance from that legal
 * opening on the pinned seed.
 */
async function driveCpuP1Starlight(page: Page, maxSteps = 1600): Promise<{ started: boolean; startGap: number; whiffs: number }> {
  const keys: HeldKeys = { held: new Set() };
  let lastHeavy = -100, whiffs = 0;
  try {
    for (let step = 0; step < maxSteps; step++) {
      if ((await attr(page, 'phase')) !== 'fighting') break;
      if ((await attr(page, 'player-action')) === KEY) return { started: true, startGap: await gap(page), whiffs };
      const px = await num(page, 'player-x'), wx = await num(page, 'worker-x');
      const g = Math.abs(wx - px);
      const busy = (await attr(page, 'player-action')) !== '' || (await attr(page, 'worker-action')) !== ''
        || (await attr(page, 'player-reaction')) !== '' || (await attr(page, 'worker-reaction')) !== ''
        || (await num(page, 'player-y')) > 0 || (await num(page, 'worker-y')) > 0
        || (await num(page, 'player-stop')) > 0 || (await num(page, 'worker-stop')) > 0;
      if (busy) {
        await setHeld(page, keys, []);
        await page.clock.runFor(8);
        continue;
      }
      if (g > 412) {
        await setHeld(page, keys, []);
        await page.clock.runFor(8);
      } else if (g > 350) {
        await setHeld(page, keys, [wx > px ? 'ArrowLeft' : 'ArrowRight']);
        await page.clock.runFor(8);
      } else {
        await setHeld(page, keys, []);
        if (step - lastHeavy >= 10) {
          lastHeavy = step; whiffs++;
          await page.keyboard.down('Digit2');
          await page.clock.runFor(24);
          await page.keyboard.up('Digit2');
        }
        await page.clock.runFor(8);
      }
    }
  } finally {
    await setHeld(page, keys, []);
  }
  return { started: (await attr(page, 'player-action')) === KEY, startGap: await gap(page), whiffs };
}

test('public Against CPU puts Angelika on P1 against human P2 Boxer, preserves seating through cancel and rematch, and starts Starlight', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'desktop keyboard Versus route');
  test.setTimeout(600_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 1366, height: 768 });
  await settings(page);
  await pinRoundSeed(page, 4);
  await page.clock.install({ time: new Date('2026-12-27T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-27T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').click();
  await expect(page.locator('#versus-select')).toBeVisible();

  // The CPU visit keeps its P2 default and exposes the seat switch before Start.
  await page.locator('#versus-mode-cpu').click();
  const select = page.locator('#versus-select');
  await expect(select).toHaveAttribute('data-mode', 'cpu');
  await expect(select).toHaveAttribute('data-cpu-seat', 'p2');
  await expect(select).toHaveAttribute('data-human-seat', 'p1');
  await expect(page.locator('#versus-seat-p2')).toBeDisabled();
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Рабочий');
  const toggle = page.locator('#versus-cpu-seat-toggle');
  await expect(toggle).toBeVisible();
  await expect(toggle).toHaveText('CPU → P1');
  await expect(toggle).toHaveAccessibleName('CPU → P1');
  await expect(toggle).toHaveAccessibleDescription('Перенести CPU на место P1');

  // Choosing P1 joins P1's human device, then moving CPU to P1 releases it.
  await page.locator('#versus-seat-p1').click();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', 'keys-p1');
  await toggle.click();
  await expect(select).toHaveAttribute('data-cpu-seat', 'p1');
  await expect(select).toHaveAttribute('data-human-seat', 'p2');
  await expect(page.locator('#versus-seat-p1')).toBeDisabled();
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-source', '');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('CPU · Участковый');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'false');
  await expect(page.locator('.versus-select-seat-p2')).toHaveAttribute('data-cpu', 'false');
  await expect(page.locator('#versus-join-p2')).toBeVisible();
  await expect(toggle).toHaveText('CPU → P2');

  // The human P2 claims the second keyboard group; P1 keys do not move P2.
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'keys-p2');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('Клавиатура 2');
  await page.locator('#versus-seat-p2').focus();
  await page.keyboard.press('KeyD');
  await page.clock.runFor(100);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'boxer');
  await page.keyboard.press('ArrowRight');
  await page.clock.runFor(100);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'worker');
  await page.keyboard.press('ArrowLeft');
  await page.clock.runFor(100);
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'boxer');

  // Switching back to P2 CPU releases the human P2 device, then P1 CPU again.
  await toggle.click();
  await expect(select).toHaveAttribute('data-cpu-seat', 'p2');
  await expect(page.locator('#versus-seat-p2')).toBeDisabled();
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('CPU · Участковый');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-joined', 'false');
  await toggle.click();
  await expect(select).toHaveAttribute('data-cpu-seat', 'p1');
  await page.locator('#versus-seat-p2').click();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'keys-p2');

  // Human P2 Boxer confirms; the CPU P1 default opponent accepts; edit picks Angelika.
  await page.locator('#versus-ready-p2').click();
  await expect(select).toHaveAttribute('data-phase', 'arena');
  await expect(select).toHaveAttribute('data-launch-id', '');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-character', 'boxer');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('CPU · Участковый');
  await expect(page.locator('#versus-edit-p1')).toBeVisible();
  await page.locator('#versus-edit-p1').click();
  await expect(select).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-ready-p1')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await page.clock.runFor(100);
  await expect(page.locator('#versus-card-boxer')).toHaveAttribute('data-p1', 'cursor');
  await page.keyboard.press('ArrowLeft');
  await page.clock.runFor(100);
  await expect(page.locator('#versus-card-angelika')).toHaveAttribute('data-p1', 'cursor');
  await page.keyboard.press('Enter');
  await expect(select).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('CPU · Анжелика');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(page.locator('#versus-card-angelika .versus-select-marks')).toContainText('CPU');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await page.screenshot({ path: path.join(shots(), 'cpu-p1-ready-1366x768-ru.png') });

  // Escape reopens the CPU opponent, the next Escape cancels it back with the
  // P1 CPU seating and the P2 device ownership intact.
  await page.keyboard.press('Escape');
  await expect(select).toHaveAttribute('data-cpu-pick', 'true');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'false');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-ready', 'true');
  await page.keyboard.press('Escape');
  await expect(select).toHaveAttribute('data-cpu-pick', 'false');
  await expect(select).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('CPU · Анжелика');
  await expect(page.locator('#versus-seat-p1')).toHaveAttribute('data-ready', 'true');
  await expect(select).toHaveAttribute('data-cpu-seat', 'p1');
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'keys-p2');

  // One explicit Start launches the inverse assignment.
  await expect(page.locator('#arena-start')).toBeEnabled();
  await page.locator('#arena-start').click();
  await expect(page.locator('body')).toHaveAttribute('data-screen', 'versus');
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'angelika-boxer');
  const fight = page.locator('.versus-fight');
  await expect(fight).toHaveAttribute('data-p1-controller', 'ai');
  await expect(fight).toHaveAttribute('data-p2-controller', 'human');
  await expect(fight).toHaveAttribute('data-cpu-seat', 'p1');
  await expect(fight).toHaveAttribute('data-p1-device', '');
  await expect(fight).toHaveAttribute('data-p2-device', 'keys-p2');
  await expect(page.locator('#versus-devices')).toHaveText('CPU · Клавиатура 2');
  await toFighting(page);
  await arena(page).focus();

  // Human P2 keyboard movement and guard drive the Boxer while CPU P1 owns no device.
  const beforeMove = await num(page, 'worker-x');
  await page.keyboard.down('ArrowLeft');
  let walkedTo = beforeMove;
  for (let i = 0; i < 30; i++) {
    await page.clock.runFor(20);
    if ((await attr(page, 'worker-reaction')) === '') walkedTo = Math.min(walkedTo, await num(page, 'worker-x'));
  }
  await page.keyboard.up('ArrowLeft');
  await page.clock.runFor(40);
  expect(walkedTo, 'human P2 ArrowLeft moves forward').toBeLessThan(beforeMove);
  await page.keyboard.down('Digit5');
  let blocking = false;
  for (let i = 0; i < 30 && !blocking; i++) {
    await page.clock.runFor(20);
    blocking = (await attr(page, 'worker-blocking')) === 'true';
  }
  await page.keyboard.up('Digit5');
  expect(blocking, 'human P2 Digit5 raises guard').toBe(true);
  for (let i = 0; i < 60 && (await attr(page, 'worker-blocking')) === 'true'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'false');

  // A round with an idle human ends by the CPU policy; the result board opens the rematch.
  await spendRound(page);
  await toResult(page);
  await expect(page.locator('#versus-result-score')).toHaveText('2 : 0');
  await expect(page.locator('#versus-result-title')).toContainText('P1');
  await cashRematch(page, fight);
  await waitPhase(page, 'fighting');
  await arena(page).focus();

  // The rematch keeps the seating and the production Angelika policy starts Starlight.
  const hpBefore = await hpNow(page, 'worker');
  const drive = await driveCpuP1Starlight(page);
  expect(drive.started, 'CPU P1 Angelika starts Starlight Entrance').toBe(true);
  expect(drive.startGap, 'the Starlight start sits in the measured outer band').toBeGreaterThan(282);
  expect(drive.startGap).toBeLessThanOrEqual(389);
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'windup'
    && (await num(page, 'player-action-time')) >= 0.05 && (await num(page, 'player-action-time')) < 0.14,
  'cpu-p1-starlight-cue-1366x768-ru.png');
  await shotWhen(page, async () => (await attr(page, 'player-action')) === KEY && (await attr(page, 'player-cel')) === 'active'
    && (await attr(page, 'worker-blind')) !== '',
  'cpu-p1-starlight-flash-blind-1366x768-ru.png');
  expect(Number(await attr(page, 'worker-blind')), 'the flash blinds the open human P2 Boxer').toBeGreaterThan(0.7);
  expect(await hpNow(page, 'worker'), 'the flash deals zero direct damage').toBe(hpBefore);
  expect(errors).toEqual([]);
});

async function cashRematch(page: Page, fight: ReturnType<Page['locator']>): Promise<void> {
  await page.locator('#versus-rematch').click();
  await expect(page.locator('#versus-score')).toHaveText('0–0');
  await expect(fight).toHaveAttribute('data-p1-controller', 'ai');
  await expect(fight).toHaveAttribute('data-p2-controller', 'human');
  await expect(fight).toHaveAttribute('data-cpu-seat', 'p1');
  await expect(fight).toHaveAttribute('data-p1-device', '');
  await expect(fight).toHaveAttribute('data-p2-device', 'keys-p2');
  await expect(page.locator('#versus-devices')).toHaveText('CPU · Клавиатура 2');
  await expect(arena(page)).toHaveAttribute('data-phase', 'countdown', { timeout: 20_000 });
}

test('CPU seat switch and P1 assignment stay reachable across the acceptance viewports and locales', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'viewport sweep on the desktop project');
  test.setTimeout(300_000);
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  for (const [width, height, lang] of [
    [320, 568, 'ru'],
    [390, 844, 'en'],
    [844, 390, 'ru'],
    [768, 1024, 'en'],
    [1366, 768, 'ru'],
    [1920, 1080, 'en'],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`${origin}/game.html?renderScale=0.25&lang=${lang}`);
    await expect(page.locator('#versus')).toBeVisible();
    await page.locator('#versus').click();
    await expect(page.locator('#versus-select')).toBeVisible();
    await page.locator('#versus-mode-cpu').click();
    await page.locator('#versus-cpu-seat-toggle').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-cpu-seat', 'p1');
    await page.locator('#versus-seat-p2').click();
    await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-joined', 'true');
    await page.locator('#versus-ready-p2').click();
    await expect(page.locator('#versus-select')).toHaveAttribute('data-phase', 'arena');
    await expect(page.locator('#versus-edit-p1')).toBeVisible();
    const metrics = await page.evaluate(() => {
      const read = (selector: string) => {
        const element = document.querySelector<HTMLElement>(selector);
        if (!element) return null;
        const rect = element.getBoundingClientRect();
        const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
        return {
          x: rect.x, y: rect.y, right: rect.right, bottom: rect.bottom, width: rect.width, height: rect.height,
          hit: !!hit && (hit === element || element.contains(hit)),
        };
      };
      return {
        toggle: read('#versus-cpu-seat-toggle'),
        edit: read('#versus-edit-p1'),
        exit: read('#versus-exit'),
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        overflowY: document.documentElement.scrollHeight - window.innerHeight,
      };
    });
    expect(metrics.toggle, `${width}x${height} toggle`).not.toBeNull();
    for (const [name, box] of [['toggle', metrics.toggle], ['edit', metrics.edit], ['exit', metrics.exit]] as const) {
      expect(box!.x, `${width}x${height} ${name} left`).toBeGreaterThanOrEqual(-0.5);
      expect(box!.y, `${width}x${height} ${name} top`).toBeGreaterThanOrEqual(-0.5);
      expect(box!.right, `${width}x${height} ${name} right`).toBeLessThanOrEqual(width + 0.5);
      expect(box!.bottom, `${width}x${height} ${name} bottom`).toBeLessThanOrEqual(height + 0.5);
      expect(box!.width, `${width}x${height} ${name} width`).toBeGreaterThanOrEqual(44);
      expect(box!.height, `${width}x${height} ${name} height`).toBeGreaterThanOrEqual(44);
      expect(box!.hit, `${width}x${height} ${name} is the hit target`).toBe(true);
    }
    const overlapX = Math.min(metrics.toggle!.right, metrics.edit!.right) - Math.max(metrics.toggle!.x, metrics.edit!.x);
    const overlapY = Math.min(metrics.toggle!.bottom, metrics.edit!.bottom) - Math.max(metrics.toggle!.y, metrics.edit!.y);
    expect(overlapX <= 0.5 || overlapY <= 0.5, `${width}x${height} toggle and edit do not overlap (${overlapX.toFixed(1)}×${overlapY.toFixed(1)})`).toBe(true);
    expect(metrics.overflowX, `${width}x${height} no horizontal overflow`).toBeLessThanOrEqual(0);
    expect(metrics.overflowY, `${width}x${height} no vertical overflow`).toBeLessThanOrEqual(1);
    await page.screenshot({ path: path.join(shots(), `cpu-p1-selector-${width}x${height}-${lang}.png`) });
  }
});

test('short landscape keeps both portrait buttons usable while replacing the CPU opponent', async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'resize a single open selector');
  test.setTimeout(120_000);
  for (const [lang, cpu, human] of [['ru', 'p2', 'p1'], ['en', 'p1', 'p2']] as const) {
    await page.setViewportSize({ width: 960, height: 540 });
    await page.goto(`${origin}/game.html?renderScale=0.25&lang=${lang}`);
    await page.locator('#versus').click();
    await page.locator('#versus-mode-cpu').click();
    if (cpu === 'p1') await page.locator('#versus-cpu-seat-toggle').click();
    await page.locator(`#versus-seat-${human}`).click();
    await page.locator(`#versus-ready-${human}`).click();
    const select = page.locator('#versus-select');
    const edit = page.locator(`#versus-edit-${cpu}`);
    for (const [i, height] of [520, 521, 540, 560, 576, 640, 641, 540].entries()) {
      await page.setViewportSize({ width: 960, height });
      await expect(select).toHaveAttribute('data-phase', 'arena');
      for (const seat of ['p1', 'p2']) {
        const button = page.locator(`#versus-edit-${seat}`);
        const reachable = await button.evaluate(e => {
          const r = e.getBoundingClientRect();
          if (r.width < 44 || r.height < 44) return false;
          for (let ancestor = e.parentElement; ancestor; ancestor = ancestor.parentElement) {
            const box = ancestor.getBoundingClientRect();
            const style = getComputedStyle(ancestor);
            if (style.overflowY !== 'visible' && (r.top < box.top - .5 || r.bottom > box.bottom + .5)) return false;
            if (style.overflowX !== 'visible' && (r.left < box.left - .5 || r.right > box.right + .5)) return false;
          }
          return e.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
        expect(reachable, `${lang} ${seat} at 960×${height}`).toBe(true);
      }
      await edit.click();
      await expect(select).toHaveAttribute('data-cpu-pick', 'true');
      const fighter = i % 2 ? 'officer' : 'animator';
      await page.locator(`#versus-card-${fighter}`).click();
      await expect(select).toHaveAttribute('data-cpu-pick', 'false');
      await expect(page.locator(`#versus-seat-${cpu}`)).toHaveAttribute('data-character', fighter);
      await expect(page.locator('#arena-start')).toBeEnabled();
    }
    await page.locator('#arena-start').click();
    await expect(page.locator('body')).toHaveAttribute('data-lineup', cpu === 'p1' ? 'officer-boxer' : 'boxer-officer');
  }
});

/** Chrome touch pipeline point helper. */
async function touchPoint(page: Page, selector: string): Promise<{ x: number; y: number }> {
  const box = await page.locator(selector).boundingBox();
  expect(box, `${selector} has a box`).not.toBeNull();
  return { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 };
}

test('touch selector assigns CPU to P1 and the touch panel drives the human P2 Boxer in the live match', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'mobile touch route');
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.setViewportSize({ width: 390, height: 844 });
  await settings(page);
  await page.clock.install({ time: new Date('2026-12-27T09:00:00Z') });
  await page.goto(`${origin}/game.html?renderScale=0.25&lang=ru`);
  await page.clock.pauseAt(new Date('2026-12-27T10:00:00Z'));
  await expect(page.locator('#versus')).toBeVisible();
  await page.locator('#versus').tap();
  await expect(page.locator('#versus-select')).toBeVisible();
  const select = page.locator('#versus-select');
  await page.locator('#versus-mode-cpu').tap();
  await expect(select).toHaveAttribute('data-cpu-seat', 'p2');
  await page.locator('#versus-cpu-seat-toggle').tap();
  await expect(select).toHaveAttribute('data-cpu-seat', 'p1');
  await expect(select).toHaveAttribute('data-human-seat', 'p2');
  await page.locator('#versus-seat-p2').tap();
  await expect(page.locator('#versus-seat-p2')).toHaveAttribute('data-source', 'touch');
  await expect(page.locator('#versus-seat-p2 .versus-select-source')).toHaveText('Сенсор');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('CPU · Участковый');
  await page.locator('#versus-ready-p2').tap();
  await expect(select).toHaveAttribute('data-phase', 'arena');
  await page.locator('#versus-edit-p1').tap();
  await expect(select).toHaveAttribute('data-cpu-pick', 'true');
  await page.locator('#versus-card-angelika').tap();
  await expect(select).toHaveAttribute('data-phase', 'arena');
  await expect(page.locator('#versus-seat-p1 .versus-select-source')).toHaveText('CPU · Анжелика');
  await page.locator('#arena-start').tap();
  await expect(page.locator('body')).toHaveAttribute('data-lineup', 'angelika-boxer');
  const fight = page.locator('.versus-fight');
  await expect(fight).toHaveAttribute('data-p1-controller', 'ai');
  await expect(fight).toHaveAttribute('data-p2-controller', 'human');
  await expect(fight).toHaveAttribute('data-cpu-seat', 'p1');
  await expect(fight).toHaveAttribute('data-p1-device', '');
  await expect(fight).toHaveAttribute('data-p2-device', 'touch');
  await expect(fight).toHaveAttribute('data-touch-seat', 'p2');
  await expect(page.locator('#versus-devices')).toHaveText('CPU · Сенсор');
  await toFighting(page);
  await expect(page.locator('.versus-fight .touch-controls')).toBeVisible();

  const cdp: CDPSession = await page.context().newCDPSession(page);
  const sendTouch = (type: 'touchStart' | 'touchEnd', points: { x: number; y: number; id: number }[]) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: points });

  // Hold the left panel button: the human P2 Boxer walks toward the CPU P1.
  const beforeX = await num(page, 'worker-x');
  const left = await touchPoint(page, '.versus-fight .touch-controls [data-input="left"]');
  await sendTouch('touchStart', [{ ...left, id: 1 }]);
  await page.clock.runFor(200);
  await sendTouch('touchEnd', []);
  await page.clock.runFor(40);
  expect(await num(page, 'worker-x'), 'the touch panel moves the human P2 Boxer').toBeLessThan(beforeX);

  // Hold the block button: the same panel raises the human P2 guard.
  const block = await touchPoint(page, '.versus-fight .touch-controls [data-input="block"]');
  await sendTouch('touchStart', [{ ...block, id: 2 }]);
  let blocking = false;
  for (let i = 0; i < 20 && !blocking; i++) {
    await page.clock.runFor(20);
    blocking = (await attr(page, 'worker-blocking')) === 'true';
  }
  await sendTouch('touchEnd', []);
  expect(blocking, 'the touch panel raises the human P2 guard').toBe(true);
  for (let i = 0; i < 40 && (await attr(page, 'worker-blocking')) === 'true'; i++) await page.clock.runFor(20);
  await expect(arena(page)).toHaveAttribute('data-worker-blocking', 'false');
  expect(errors).toEqual([]);
});
